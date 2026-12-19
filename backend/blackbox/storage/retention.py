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
        deleted = db.execute(
            "DELETE FROM sessions WHERE id=? AND updated_at<? AND status!='running'",
            (sid, cutoff),
        )
        if deleted.rowcount == 1:
            remove_session_artifacts(settings, sid)
    # Cascades remove expired rows first. Only sweep local files with no surviving reference.
    folder = settings.data_dir/'attachments'
    if folder.is_symlink():
        return
    referenced = {r['path'] for r in db.rows('SELECT path FROM attachments')}
    for path in folder.iterdir():
        if path.is_file() and str(path) not in referenced:
            path.unlink()


def delete_session_data(settings, db, sid):
    """Remove only this session's files after its database deletion succeeds."""
    folder = settings.data_dir/'attachments'
    rows = db.rows('SELECT id, path FROM attachments WHERE session_id=?', (sid,))
    if db.execute('DELETE FROM sessions WHERE id=?', (sid,)).rowcount != 1:
        return
    remove_session_artifacts(settings, sid)
    if not rows:
        return
    referenced = {r['path'] for r in db.rows('SELECT path FROM attachments')}
    try:
        root = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW)
    except (FileNotFoundError, NotADirectoryError):
        return
    try:
        for row in rows:
            aid = row['id']
            if not isinstance(aid, str) or not re.fullmatch(r'[0-9a-f]{32}', aid):
                continue
            if row['path'] in referenced:
                continue
            for name in (aid + '.png', aid + '.jpg'):
                if row['path'] == str(folder/name):
                    try:
                        os.unlink(name, dir_fd=root)
                    except FileNotFoundError:
                        pass
    finally:
        os.close(root)
