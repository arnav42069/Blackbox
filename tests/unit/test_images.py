import io

import pytest
from PIL import Image, PngImagePlugin

from blackbox.storage.images import normalize


def test_normalize_strips_metadata_and_downsizes():
    info = PngImagePlugin.PngInfo()
    info.add_text('secret', 'private metadata')
    b=io.BytesIO()
    Image.new('RGB', (3000, 1000), 'white').save(b, format='PNG', pnginfo=info)
    data, mime, dims = normalize(b.getvalue())
    assert dims == (1600, 533) and mime == 'image/png'
    with Image.open(io.BytesIO(data)) as image:
        assert not image.info


@pytest.mark.parametrize('data', [b'<svg onload=alert(1)>', b'fake PNG', b'x'*(8*1024*1024+1)])
def test_invalid_image(data):
    with pytest.raises(ValueError):
        normalize(data)


def test_dimension_cap():
    b=io.BytesIO()
    Image.new('RGB',(4097,1)).save(b,format='PNG')
    with pytest.raises(ValueError):
        normalize(b.getvalue())


def test_upload_rejects_redirect_after_startup(tmp_path):
    from blackbox.settings import Settings
    from blackbox.storage import images
    from blackbox.storage.db import Database

    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    sid = db.create_session('fixture')['id']
    folder = settings.data_dir/'attachments'
    folder.rename(tmp_path/'outside')
    folder.symlink_to(tmp_path/'outside', target_is_directory=True)
    with pytest.raises(ValueError, match='Image storage unavailable'):
        images.store(settings, db, sid, (b'image', 'image/png', (1, 1)))
    assert not list((tmp_path/'outside').iterdir())
    assert not db.rows('SELECT id FROM attachments')
    db.close()


def test_upload_transaction_rolls_back_in_original_folder(tmp_path):
    import sqlite3
    from blackbox.settings import Settings
    from blackbox.storage import images
    from blackbox.storage.db import Database

    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    sid = db.create_session('fixture')['id']
    folder = settings.data_dir/'attachments'
    original = tmp_path/'original'
    with pytest.raises(sqlite3.IntegrityError):
        with images.message_transaction(settings, db, sid, [(b'image', 'image/png', (1, 1))]*2) as stored:
            folder.rename(original)
            folder.mkdir()
            for _, path in stored:
                path.write_bytes(b'preserve')
            db.execute('INSERT INTO sessions SELECT * FROM sessions')
    assert not list(original.iterdir())
    assert not db.rows('SELECT id FROM attachments')
    assert [path.read_bytes() for _, path in stored] == [b'preserve']*2
    db.close()
