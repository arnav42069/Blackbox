"""Session exports use only synthetic local records and the paired test client."""

import asyncio
import threading

import pytest


async def test_export_never_silently_drops_earlier_messages(app, client):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    path = f'/api/sessions/{sid}/export'
    insert = "INSERT INTO messages VALUES (?, ?, 'user', ?, ?, '[]', '{}')"
    with db.transaction():
        db.conn.executemany(insert, (
            (str(i), sid, f'fixture message {i}', i) for i in range(10000)
        ))
    response = await client.get(path)
    assert response.status_code == 200
    messages = response.json()['messages']
    assert len(messages) == 10000
    assert messages[0]['content'] == 'fixture message 0'
    assert messages[-1]['content'] == 'fixture message 9999'

    db.execute(insert, ('overflow', sid, 'overflow sentinel', 10000))
    response = await client.get(path)
    assert response.status_code == 422
    assert '10,000' in response.json()['error']['message']
    assert 'fixture message' not in response.text
    assert 'overflow sentinel' not in response.text


async def test_export_is_scoped_and_redacted(app, client):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    other = db.create_session('fixture:4b')['id']
    insert = "INSERT INTO messages VALUES (?, ?, 'user', ?, 1, '[]', '{}')"
    db.execute(insert, ('one', sid, 'password=synthetic-only'))
    db.execute(insert, ('two', other, 'unrelated conversation'))
    response = await client.get(f'/api/sessions/{sid}/export')
    assert response.status_code == 200
    assert response.json()['messages'] == [{
        'role': 'user', 'content': 'password=[REDACTED]', 'created_at': 1, 'attachment_ids': [],
    }]


async def test_export_ignores_unavailable_internal_metadata(app, client):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    db.execute(
        "INSERT INTO messages VALUES (?, ?, 'user', ?, 1, ?, ?)",
        ('fixture', sid, 'retained content', '["reference"]', 'unreadable internal metadata'),
    )
    response = await client.get(f'/api/sessions/{sid}/export')
    assert response.status_code == 200
    assert response.json()['messages'] == [{
        'role': 'user', 'content': 'retained content', 'created_at': 1, 'attachment_ids': ['reference'],
    }]


async def test_export_orders_equal_timestamps_by_insertion(app, client):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    for mid, ts in [('last', 2), ('z', 1), ('a', 1)]:
        db.execute("INSERT INTO messages VALUES (?, ?, 'user', ?, ?, '[]', '{}')", (mid, sid, mid, ts))
    response = await client.get(f'/api/sessions/{sid}/export')
    assert [row['content'] for row in response.json()['messages']] == ['z', 'a', 'last']


@pytest.mark.parametrize('raw', [None, 'invalid fixture', 'null', '{}', '["fixture", 2]', '[" "]'])
async def test_export_rejects_damaged_references_without_disclosing_content(app, client, raw):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    db.execute("INSERT INTO messages VALUES (?, ?, 'user', ?, 1, ?, '{}')",
               ('bad', sid, 'private fixture', raw))
    response = await client.get(f'/api/sessions/{sid}/export')
    assert response.status_code == 422
    assert 'attachment references' in response.json()['error']['message']
    assert 'fixture' not in response.text
    assert db.one("SELECT attachment_ids_json FROM messages WHERE id='bad'")['attachment_ids_json'] == raw
    other = db.create_session('fixture:4b')['id']
    assert (await client.get(f'/api/sessions/{other}/export')).json()['messages'] == []


async def test_export_cleanup_allows_independent_session_reads(app, client, monkeypatch):
    from blackbox.storage import files

    sid = app.state.db.create_session('fixture:4b')['id']
    app.state.db.message(sid, 'user', 'password=fixture')
    entered = threading.Event()
    release = threading.Event()
    timed_out = threading.Event()
    original = files.clean_value

    def hold_cleanup(value):
        if isinstance(value, dict) and 'messages' in value:
            entered.set()
            if not release.wait(3):
                timed_out.set()
        return original(value)

    monkeypatch.setattr(files, 'clean_value', hold_cleanup)
    export = asyncio.create_task(client.get(f'/api/sessions/{sid}/export'))
    try:
        assert await asyncio.to_thread(entered.wait, 2)
        listing = await asyncio.wait_for(client.get('/api/sessions'), timeout=2)
        assert listing.status_code == 200
        assert any(row['id'] == sid for row in listing.json())
        app.state.db.message(sid, 'user', 'later fixture message')
        assert not timed_out.is_set()
        assert not export.done()
    finally:
        release.set()
        response = await asyncio.wait_for(export, timeout=3)
    assert response.status_code == 200
    assert response.headers['content-type'] == 'application/json'
    assert [m['content'] for m in response.json()['messages']] == ['password=[REDACTED]']


async def test_export_decodes_attachment_references_outside_database_lock(app, client, monkeypatch):
    import json
    from types import SimpleNamespace
    from blackbox.storage import db as storage

    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    db.message(sid, 'user', 'fixture', attachments=['marker'])
    entered = threading.Event()
    release = threading.Event()

    def hold_decode(value):
        if value == '["marker"]':
            entered.set()
            release.wait(3)
        return json.loads(value)

    monkeypatch.setattr(storage, 'json', SimpleNamespace(loads=hold_decode))
    task = asyncio.create_task(client.get(f'/api/sessions/{sid}/export'))
    try:
        assert await asyncio.to_thread(entered.wait, 2)
        acquired = db.lock.acquire(blocking=False)
        if acquired:
            db.lock.release()
        assert acquired, 'export should release database access before attachment decoding'
    finally:
        release.set()
        response = await asyncio.wait_for(task, timeout=3)
    assert response.json()['messages'][0]['attachment_ids'] == ['marker']


@pytest.mark.parametrize(('field', 'value'), [
    ('title', None), ('model', None), ('content', None), ('role', None),
    ('created_at', None), ('created_at', float('inf')), ('created_at', 'invalid'),
])
async def test_export_rejects_unusable_fields_without_partial_data(app, client, field, value):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    mid = db.message(sid, 'user', 'private fixture')
    table, key = ('sessions', sid) if field in ('title', 'model') else ('messages', mid)
    db.execute(f'UPDATE {table} SET {field}=? WHERE id=?', (value, key))
    response = await client.get(f'/api/sessions/{sid}/export')
    assert response.status_code == 422
    assert 'invalid transcript' in response.json()['error']['message']
    assert 'fixture' not in response.text
    assert db.one(f'SELECT {field} FROM {table} WHERE id=?', (key,))[field] == value


async def test_export_keeps_empty_message_and_zero_timestamp(app, client):
    db = app.state.db
    sid = db.create_session('fixture:4b')['id']
    mid = db.message(sid, 'assistant', '')
    db.execute('UPDATE messages SET created_at=0 WHERE id=?', (mid,))
    response = await client.get(f'/api/sessions/{sid}/export')
    assert response.status_code == 200
    assert response.json()['messages'] == [{
        'role': 'assistant', 'content': '', 'created_at': 0, 'attachment_ids': [],
    }]
