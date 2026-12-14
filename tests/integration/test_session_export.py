"""Session exports use only synthetic local records and the paired test client."""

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
