import os
import re
import shutil
from .db import now


def remove_session_artifacts(settings, sid):
    """Only remove generated session directories under the real artifact root."""
    if not isinstance(sid, str) or not re.fullmatch(r'[0-9a-f]{32}', sid):
        return
    try:
        root = os.open(settings.data_dir/'artifacts', os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return  # Best effort, including missing or redirected roots.
    try:
        shutil.rmtree(sid, dir_fd=root, ignore_errors=True)
    finally:
        os.close(root)


def prune(settings, db):
    """Retention is applied on startup/settings changes; never delete an active session."""
    cutoff = now() - settings.prefs.retention_days * 86400
    for row in db.rows("SELECT id FROM sessions WHERE updated_at<? AND status!='running'", (cutoff,)):
        sid = row['id']
        remove_session_artifacts(settings, sid)
        db.execute('DELETE FROM sessions WHERE id=?', (sid,))
    # Cascades remove expired rows first. Only sweep local files with no surviving reference.
    folder = settings.data_dir/'attachments'
    if folder.is_symlink():
        return
    referenced = {r['path'] for r in db.rows('SELECT path FROM attachments')}
    for path in folder.iterdir():
        if path.is_file() and str(path) not in referenced:
            path.unlink()
