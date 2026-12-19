import shutil
from .db import now


def prune(settings, db):
    """Retention is applied on startup/settings changes; never delete an active session."""
    cutoff = now() - settings.prefs.retention_days * 86400
    for row in db.rows("SELECT id FROM sessions WHERE updated_at<? AND status!='running'", (cutoff,)):
        sid = row['id']
        shutil.rmtree(settings.data_dir/'artifacts'/sid, ignore_errors=True)
        db.execute('DELETE FROM sessions WHERE id=?', (sid,))
    # Cascades remove expired rows first. Only sweep local files with no surviving reference.
    folder = settings.data_dir/'attachments'
    if folder.is_symlink():
        return
    referenced = {r['path'] for r in db.rows('SELECT path FROM attachments')}
    for path in folder.iterdir():
        if path.is_file() and str(path) not in referenced:
            path.unlink()
