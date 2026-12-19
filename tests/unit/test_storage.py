import os
import sqlite3
from pathlib import Path

import pytest

from blackbox.storage.db import Database,now,uid
from blackbox.settings import Settings
from blackbox.storage.retention import prune


def test_restart_preserves_history_revokes_scope_and_interrupts_tools(tmp_path):
    db=Database(tmp_path/'test.db')
    sid=db.create_session('fixture:4b')['id']
    db.message(sid,'user','Persistent goal')
    rid,tid=uid(),uid()
    db.execute("UPDATE sessions SET status='running',scope_json=? WHERE id=?",('{"authorization_attested":true}',sid))
    db.execute("INSERT INTO runs VALUES (?,?,?,NULL,'running','{}','{}')",(rid,sid,now()))
    db.execute("INSERT INTO tool_events VALUES (?,?,?,'{}','{}',NULL,'running',?,NULL)",(tid,rid,'fixture',now()))
    db.event(sid,rid,'tool_started',{'tool_id':tid,'name':'fixture'})
    db.close()
    db=Database(tmp_path/'test.db')
    assert db.session(sid)['status']=='interrupted' and db.session(sid)['scope'] is None
    assert db.messages(sid)[0]['content']=='Persistent goal'
    assert db.one('SELECT status FROM tool_events')['status']=='interrupted'
    assert db.events(sid)[-1]['reason']=='interrupted'
    cursor=db.events(sid)[0]['event_id']
    assert all(e['event_id']>cursor for e in db.events(sid,cursor))
    assert tmp_path.joinpath('test.db').stat().st_mode & 0o777 == 0o600
    db.close()


def test_retention_and_orphan_cleanup(tmp_path):
    settings=Settings(data_dir=tmp_path/'data',config_dir=tmp_path/'config')
    settings.prepare()
    db=Database(settings.data_dir/'blackbox.db')
    sid=db.create_session('fixture')['id']
    db.execute('UPDATE sessions SET updated_at=0 WHERE id=?',(sid,))
    (settings.data_dir/'attachments'/'orphan.png').write_bytes(b'incomplete upload')
    prune(settings,db)
    assert db.session(sid) is None
    assert not list((settings.data_dir/'attachments').iterdir())
    db.close()


def test_diagnostic_connection_does_not_interrupt_running_database(tmp_path):
    db=Database(tmp_path/'test.db')
    sid=db.create_session('fixture')['id']
    rid=uid()
    db.execute("UPDATE sessions SET status='running',scope_json=? WHERE id=?", ('{"authorization_attested":true}',sid))
    db.execute("INSERT INTO runs VALUES (?,?,?,NULL,'running','{}','{}')",(rid,sid,now()))
    diagnostic=Database(tmp_path/'test.db',recover=False)
    assert diagnostic.session(sid)['status']=='running'
    assert diagnostic.session(sid)['scope']['authorization_attested']
    diagnostic.close()
    db.close()


def test_recent_history_keeps_latest_ties_after_index_upgrade(tmp_path):
    path = tmp_path / 'history.db'
    db = Database(path)
    try:
        sid = db.create_session('fixture:4b')['id']
        other = db.create_session('fixture:4b')['id']
        for mid, owner in [('z', sid), ('a', sid), ('x', other), ('b', sid)]:
            db.execute("INSERT INTO messages VALUES (?, ?, 'user', ?, 1, '[]', '{}')", (mid, owner, mid))
        # Simulate reopening a populated database created before the index.
        db.execute('DROP INDEX IF EXISTS messages_session_created')
    finally:
        db.close()

    db = Database(path)
    try:
        assert [row['id'] for row in db.messages(sid, 2)] == ['a', 'b']
        assert [row['content'] for row in db.export_message_rows(sid, 10)] == ['z', 'a', 'b']
        assert db.messages(sid, 0) == []
        assert [row['id'] for row in db.messages(other)] == ['x']
        assert [row['name'] for row in db.rows('PRAGMA index_info(messages_session_created)')] == [
            'session_id', 'created_at',
        ]
    finally:
        db.close()


def test_retention_only_removes_unreferenced_local_attachments(tmp_path):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    expired = db.create_session('fixture')['id']
    retained = db.create_session('fixture')['id']
    db.execute('UPDATE sessions SET updated_at=0 WHERE id=?', (expired,))
    folder = settings.data_dir/'attachments'
    shared, stale, unrelated = folder/'shared.png', folder/'stale.png', tmp_path/'other.png'
    for path in (shared, stale, unrelated):
        path.write_bytes(b'keep unless expired')
    for sid, path in [(expired, shared), (retained, shared), (expired, stale), (expired, unrelated)]:
        db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',
                   (uid(), sid, str(path), 'image/png', '1x1', path.stat().st_size, now()))
    prune(settings, db)
    assert db.session(expired) is None
    assert db.session(retained) is not None
    assert not stale.exists()
    assert shared.read_bytes() == unrelated.read_bytes() == b'keep unless expired'
    db.close()


def test_retention_skips_redirected_attachment_folder(tmp_path):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    folder = settings.data_dir/'attachments'
    folder.rename(tmp_path/'other')
    folder.symlink_to(tmp_path/'other', target_is_directory=True)
    unrelated = tmp_path/'other'/'personal.png'
    unrelated.write_bytes(b'preserve')
    prune(settings, db)
    assert unrelated.read_bytes() == b'preserve'
    db.close()


def test_retention_confines_artifact_cleanup(tmp_path):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    root = settings.data_dir/'artifacts'
    expired = db.create_session('fixture')['id']
    (root/expired).mkdir()
    other = settings.data_dir/'other'
    other.mkdir()
    malformed = db.create_session('fixture')['id']
    db.execute('UPDATE sessions SET id=? WHERE id=?', ('../other', malformed))
    db.execute('UPDATE sessions SET updated_at=0')
    prune(settings, db)
    assert other.is_dir()
    assert not (root/expired).exists()

    root.rename(tmp_path/'outside')
    root.symlink_to(tmp_path/'outside', target_is_directory=True)
    redirected = db.create_session('fixture')['id']
    (tmp_path/'outside'/redirected).mkdir()
    db.execute('UPDATE sessions SET updated_at=0')
    prune(settings, db)
    assert (tmp_path/'outside'/redirected).is_dir()
    assert db.session(redirected) is None
    db.close()


@pytest.mark.parametrize('manual', [False, True])
def test_failed_session_delete_keeps_files(tmp_path, manual):
    from blackbox.storage.retention import delete_session_data

    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    sid = db.create_session('fixture')['id']
    db.execute('UPDATE sessions SET updated_at=0')
    artifact = settings.data_dir/'artifacts'/sid
    artifact.mkdir()
    aid = uid()
    image = settings.data_dir/'attachments'/(aid + '.png')
    image.write_bytes(b'image')
    db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',
               (aid, sid, str(image), 'image/png', '1x1', 5, now()))
    db.execute("""CREATE TRIGGER reject_delete BEFORE DELETE ON sessions
                  BEGIN SELECT RAISE(ABORT, 'delete rejected'); END""")
    with pytest.raises(sqlite3.IntegrityError, match='delete rejected'):
        if manual:
            delete_session_data(settings, db, sid)
        else:
            prune(settings, db)
    assert db.session(sid) is not None
    assert image.read_bytes() == b'image'
    assert artifact.is_dir()
    db.close()


def test_retention_rechecks_session_status_and_age(tmp_path, monkeypatch):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    active, recent = (db.create_session('fixture')['id'] for _ in range(2))
    db.execute('UPDATE sessions SET updated_at=0')
    for sid in (active, recent):
        (settings.data_dir/'artifacts'/sid).mkdir()
    original = db.rows

    def update_after_selection(sql, args=()):
        rows = original(sql, args)
        if 'FROM sessions' in sql:
            db.execute("UPDATE sessions SET status='running' WHERE id=?", (active,))
            db.execute('UPDATE sessions SET updated_at=? WHERE id=?', (now(), recent))
        return rows

    monkeypatch.setattr(db, 'rows', update_after_selection)
    prune(settings, db)
    for sid in (active, recent):
        assert db.session(sid) is not None
        assert (settings.data_dir/'artifacts'/sid).is_dir()
    db.close()


def test_retention_keeps_sweep_in_open_folder(tmp_path, monkeypatch):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.prepare()
    db = Database(settings.data_dir/'blackbox.db')
    folder = settings.data_dir/'attachments'
    outside = tmp_path/'other'
    outside.mkdir()
    (outside/'orphan.png').write_bytes(b'keep')
    (folder/'orphan.png').write_bytes(b'remove')
    original = os.scandir

    def replace_folder(root):
        folder.rename(tmp_path/'original')
        folder.symlink_to(outside, target_is_directory=True)
        return original(root)

    with monkeypatch.context() as patch:
        patch.setattr(os, 'scandir', replace_folder)
        prune(settings, db)
    assert not (tmp_path/'original'/'orphan.png').exists()
    assert (outside/'orphan.png').read_bytes() == b'keep'
    folder.unlink()
    prune(settings, db)  # Missing directory must not interrupt preference saves.
    db.close()


def test_moving_database_and_images_preserves_referenced_files(tmp_path):
    from blackbox.storage import images

    original = Settings(data_dir=tmp_path/'old', config_dir=tmp_path/'config')
    original.prepare()
    db = Database(original.data_dir/'blackbox.db')
    sid = db.create_session('fixture')['id']
    aid, path = images.store(original, db, sid, (b'image', 'image/png', (1, 1)))
    db.close()
    moved = Settings(data_dir=tmp_path/'new', config_dir=original.config_dir)
    original.data_dir.rename(moved.data_dir)
    moved.prepare()
    db = Database(moved.data_dir/'blackbox.db')
    folder = moved.data_dir/'attachments'
    orphan = folder/'orphan.png'
    orphan.write_bytes(b'incomplete')
    prune(moved, db)
    assert not orphan.exists()
    assert db.one('SELECT id FROM attachments WHERE id=?', (aid,))
    assert (folder/path.name).read_bytes() == b'image'
    path.parent.mkdir(parents=True)
    path.write_bytes(b'other')
    row = db.one('SELECT * FROM attachments WHERE id=?', (aid,))
    assert images.read_attachment(moved, row) == b'image'
    for overrides in ({'mime':'image/jpeg'}, {'id':uid()}, {'path':str(tmp_path/path.name)}):
        with pytest.raises(images.AttachmentUnavailable):
            images.read_attachment(moved, {**row, **overrides})
    from blackbox.storage.retention import delete_session_data
    delete_session_data(moved, db, sid)
    assert not (folder/path.name).exists()
    assert path.read_bytes() == b'other'
    db.close()


@pytest.mark.parametrize('name', ['attachments', 'artifacts'])
def test_prepare_rejects_redirected_managed_folders(tmp_path, name):
    settings = Settings(data_dir=tmp_path/'data', config_dir=tmp_path/'config')
    settings.data_dir.mkdir()
    outside = tmp_path/'unrelated'
    outside.mkdir()
    (outside/'file').write_text('preserve')
    before = outside.stat()
    folder = settings.data_dir/name
    folder.symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError, match=name):
        settings.prepare()
    assert outside.stat().st_mode == before.st_mode
    assert outside.stat().st_ctime_ns == before.st_ctime_ns
    assert (outside/'file').read_text() == 'preserve'
    folder.unlink()
    settings.prepare()
    assert folder.is_dir()
    assert folder.stat().st_mode & 0o777 == 0o700


def test_latest_user_message_ignores_transcript_window_and_other_sessions(tmp_path):
    db = Database(tmp_path/'test.db')
    sid = db.create_session('fixture')['id']
    other = db.create_session('fixture')['id']
    db.message(other, 'user', 'unrelated')
    assert db.latest_user_message(sid) is None
    with db.transaction():
        db.message(sid, 'user', 'earlier')
        mid = db.message(sid, 'user', 'latest', ['image'], {'source': 'fixture'})
        db.execute('UPDATE messages SET created_at=1 WHERE session_id=?', (sid,))
        for _ in range(1001):
            db.message(sid, 'assistant', 'progress')
    row = db.latest_user_message(sid)
    assert row['id'] == mid
    assert row['attachment_ids'] == ['image']
    assert row['metadata'] == {'source': 'fixture'}
    db.close()
