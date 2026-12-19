import io
import os
import re
import stat
import warnings
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from .db import uid, now
from .files import atomic_write

MAX_BYTES = 8 * 1024 * 1024


def normalize(data: bytes):
    if len(data) > MAX_BYTES:
        raise ValueError('Image exceeds 8 MiB')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.format not in {'PNG', 'JPEG', 'WEBP'}:
                    raise ValueError('Only genuine PNG, JPEG and WebP images are accepted')
                if image.width > 4096 or image.height > 4096 or image.width < 1 or image.height < 1 or getattr(image, 'n_frames', 1) > 1:
                    raise ValueError('Image must be a still image up to 4096 pixels per side')
                image.load()
                fmt = 'JPEG' if image.format == 'JPEG' else 'PNG'
                # Copy pixels to remove EXIF, ICC, text chunks and all other original metadata.
                oriented = ImageOps.exif_transpose(image).convert('RGB' if fmt == 'JPEG' else 'RGBA')
                oriented.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
                clean = Image.new(oriented.mode, oriented.size)
                clean.paste(oriented)
                buffer = io.BytesIO()
                clean.save(buffer, format=fmt, **({'quality': 90, 'optimize': True} if fmt == 'JPEG' else {}))
                return buffer.getvalue(), 'image/jpeg' if fmt == 'JPEG' else 'image/png', clean.size
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning) as e:
        raise ValueError('Invalid or unsafe image contents') from e


def store(settings, db, sid, normalized):
    data, mime, dimensions = normalized
    aid = uid()
    path = settings.data_dir/'attachments'/(aid + ('.jpg' if mime == 'image/jpeg' else '.png'))
    atomic_write(path, data)
    try:
        db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)', (aid, sid, str(path), mime, f'{dimensions[0]}x{dimensions[1]}', len(data), now()))
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return aid, path


class AttachmentUnavailable(ValueError):
    def __init__(self):
        super().__init__('Image unavailable or changed. Attach it again in a new message.')


def attachment_name(row):
    """Validate stored metadata without using its parent path for I/O."""
    if not row or not isinstance(row['id'], str) or not re.fullmatch(r'[0-9a-f]{32}', row['id']):
        return None
    extension = {'image/png': '.png', 'image/jpeg': '.jpg'}.get(row['mime'])
    if not extension or not isinstance(row['path'], str):
        return None
    name = row['id'] + extension
    return name if Path(row['path']).parts[-2:] == ('attachments', name) else None


def read_attachment(settings, row):
    """Read a single normalized image without following redirected paths."""
    name = attachment_name(row)
    if not name:
        raise AttachmentUnavailable()
    size = row['size_bytes']
    # A normalized 1600x1600 RGBA PNG can exceed the compressed upload limit.
    if not isinstance(size, int) or not 0 < size <= 12 * 1024 * 1024:
        raise AttachmentUnavailable()
    folder = settings.data_dir/'attachments'
    try:
        root = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=root)
        finally:
            os.close(root)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_size != size:
                raise AttachmentUnavailable()
            with open(fd, 'rb', closefd=False) as stream:
                data = stream.read(size + 1)
        finally:
            os.close(fd)
    except OSError:
        raise AttachmentUnavailable() from None
    if len(data) != size:
        raise AttachmentUnavailable()
    return data
