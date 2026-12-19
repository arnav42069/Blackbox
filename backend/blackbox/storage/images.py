import base64
import io
import os
import re
import stat
from contextlib import contextmanager, suppress
import warnings
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from .db import uid, now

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


def _publish(root, name, data, published):
    temporary = f'.{name}.{uid()}'
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=root)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        # Publish without replacing any existing image on an ID collision.
        os.link(temporary, name, src_dir_fd=root, dst_dir_fd=root, follow_symlinks=False)
        published.append(name)
    finally:
        with suppress(FileNotFoundError):
            os.unlink(temporary, dir_fd=root)


@contextmanager
def message_transaction(settings, db, sid, normalized):
    """Keep the same attachment directory open until the message commits."""
    if not normalized:
        with db.transaction():
            yield []
        return
    folder = settings.data_dir/'attachments'
    published, stored = [], []
    try:
        root = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            with db.transaction():
                for data, mime, dimensions in normalized:
                    aid = uid()
                    name = aid + ('.jpg' if mime == 'image/jpeg' else '.png')
                    _publish(root, name, data, published)
                    path = folder/name
                    db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',
                               (aid, sid, str(path), mime, f'{dimensions[0]}x{dimensions[1]}', len(data), now()))
                    stored.append((aid, path))
                yield stored
                os.fsync(root)
                if not os.path.samestat(os.fstat(root), folder.lstat()):
                    raise OSError('Attachment directory changed')
        except BaseException:
            for name in published:
                with suppress(OSError):
                    os.unlink(name, dir_fd=root)
            raise
        finally:
            # The database outcome is final. A close error must not prevent agent startup.
            with suppress(OSError):
                os.close(root)
    except OSError:
        raise ValueError('Image storage unavailable. Check local storage and try again.') from None


def store(settings, db, sid, normalized):
    with message_transaction(settings, db, sid, [normalized]) as stored:
        return stored[0]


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


def encode_attachment(settings, row):
    return base64.b64encode(read_attachment(settings, row)).decode('ascii')
