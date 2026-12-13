import json

import pytest

from blackbox.core.workspace_history import workspace_history
from blackbox.storage.db import Database
from blackbox.settings import Settings
from blackbox.storage.retention import prune


def seed_session(db):
    sid = db.create_session('fixture')['id']
    db.execute("INSERT INTO runs (id, session_id, status) VALUES ('past', ?, 'completed')", (sid,))
    return sid


def receipt(db, identifier, path='note.txt', content='saved'):
    output = json.dumps({'ok': True, 'truncated': False, 'stdout': content,
                         'validated_arguments': {'path': path}})
    # Tie the timestamps so the newer insertion must win.
    db.execute("""INSERT INTO tool_events (id, run_id, tool_name, output_json, status, ended_at)
                  VALUES (?, 'past', 'workspace.read', ?, 'success', 123)""", (identifier, output))


@pytest.mark.parametrize('damaged', [8, 39, 40])
def test_index_and_lookup_share_a_bounded_fallback(tmp_path, damaged):
    db = Database(tmp_path / 'history.db')
    try:
        sid = seed_session(db)
        receipt(db, 'old', content='earlier')
        receipt(db, 'valid')
        for i in range(damaged):
            # Pass the SQL filters but fail strict ToolResult validation.
            receipt(db, f'invalid-{i}', content=['invalid'])
        index = workspace_history(db, sid, 'current', '/history')
        answer = workspace_history(db, sid, 'current', '/history note.txt')
        if damaged == 40:
            assert 'No complete successful reads' in index
            assert 'No complete successful read' in answer
        else:
            assert 'Receipt valid' in index and '/history note.txt' in index
            assert 'Receipt `valid`' in answer and 'saved' in answer
            assert 'earlier' not in answer
    finally:
        db.close()


def test_index_omits_paths_that_cannot_round_trip(tmp_path):
    db = Database(tmp_path / 'history.db')
    try:
        sid = seed_session(db)
        receipt(db, 'plain')
        for i, path in enumerate([' note.txt', 'note.txt ', 'x\u2028note.txt', 'x\u0085note.txt', 'x\u007fnote.txt']):
            receipt(db, f'ambiguous-{i}', path)
        index = workspace_history(db, sid, 'current', '/history')
        assert 'Receipt plain' in index and 'ambiguous-' not in index
        assert index.count('/history ') == 1
    finally:
        db.close()


def test_history_survives_reopen_and_expires_with_its_session(tmp_path):
    settings = Settings(data_dir=tmp_path / 'data', config_dir=tmp_path / 'config')
    settings.prepare()
    path = settings.data_dir / 'history.db'
    db = Database(path)
    try:
        sid = seed_session(db)
        other = db.create_session('fixture')['id']
        receipt(db, 'retained')
    finally:
        db.close()

    db = Database(path)
    try:
        command = '/history note.txt'
        assert 'Receipt `retained`' in workspace_history(db, sid, 'current', command)
        assert 'No complete successful read' in workspace_history(db, other, 'current', command)
        db.execute('UPDATE sessions SET updated_at = 0 WHERE id = ?', (sid,))
        prune(settings, db)
        assert db.session(sid) is None and db.session(other) is not None
        assert not db.rows("SELECT id FROM tool_events WHERE id = 'retained'")
        assert 'No complete successful read' in workspace_history(db, sid, 'current', command)
    finally:
        db.close()
