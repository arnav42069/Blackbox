import os
import re
import shutil
from contextlib import contextmanager, suppress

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


@contextmanager
def _attachment_directory(folder):
    try:
        root = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW)
    except (FileNotFoundError, NotADirectoryError):
        yield None
        return
    try:
        yield root
    finally:
        os.close(root)


def _referenced_names(db):
    # The database can move with its files. Stored parent paths may be stale.
    return {os.path.basename(r['path']) for r in db.rows('SELECT path FROM attachments')
            if isinstance(r['path'], str)}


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
    with _attachment_directory(folder) as root:
        if root is None:
            return
        referenced = _referenced_names(db)
        with os.scandir(root) as files:
            for entry in files:
                if entry.name in referenced:
                    continue
                with suppress(FileNotFoundError):
                    if entry.is_file(follow_symlinks=False):
                        os.unlink(entry.name, dir_fd=root)


def delete_session_data(settings, db, sid):
    """Remove only this session's files after its database deletion succeeds."""
    folder = settings.data_dir/'attachments'
    rows = db.rows('SELECT id, path FROM attachments WHERE session_id=?', (sid,))
    if db.execute('DELETE FROM sessions WHERE id=?', (sid,)).rowcount != 1:
        return
    remove_session_artifacts(settings, sid)
    if not rows:
        return
    referenced = _referenced_names(db)
    with _attachment_directory(folder) as root:
        if root is None:
            return
        for row in rows:
            aid = row['id']
            if not isinstance(aid, str) or not re.fullmatch(r'[0-9a-f]{32}', aid):
                continue
            for name in (aid + '.png', aid + '.jpg'):
                if name not in referenced and row['path'] == str(folder/name):
                    with suppress(FileNotFoundError):
                        os.unlink(name, dir_fd=root)
