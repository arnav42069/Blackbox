from test_api import finish, new


async def test_history_is_session_local_and_never_satisfies_fresh_read(client, app, mock_ollama):
    sid, other = await new(client), await new(client)
    db = app.state.db
    path = app.state.settings.data_dir / 'workspace' / 'note.txt'
    path.write_text('old marker')

    async def send(session, text):
        await client.post(f'/api/sessions/{session}/messages', data={'text': text})
        run = await finish(app, session)
        return run['status'], db.messages(session, 1)[0]['content']

    await client.patch('/api/config/ez', json={'enabled': True})
    assert (await send(sid, 'Read workspace note.txt.'))[0] == 'completed'
    receipt = db.one("SELECT * FROM tool_events WHERE tool_name='workspace.read'")
    path.write_text('new marker')
    status, answer = await send(sid, '/history note.txt')
    assert status == 'answered'
    assert all(s in answer for s in ('Historical', '+00:00', receipt['id'], receipt['run_id'], 'old marker'))
    assert 'new marker' not in answer
    for session, query in [(other, '/history note.txt'), (sid, '/history other.txt')]:
        assert 'No complete successful read' in (await send(session, query))[1]
    assert len(db.rows('SELECT * FROM tool_events')) == 1
    assert (await send(sid, 'Read workspace note.txt and verify it contains "new marker".'))[0] == 'completed'
    assert len(db.rows('SELECT * FROM tool_events')) == 2
    await client.patch('/api/config/ez', json={'enabled': False})
    path.unlink()
    _, latest = await send(sid, '/history note.txt')
    assert 'new marker' in latest and 'old marker' not in latest
    assert not mock_ollama.requests
    history = await app.state.agent.history(sid)
    assert not any('Historical workspace.read' in message['content'] for message in history)
    db.execute("UPDATE tool_events SET output_json=json_set(output_json, '$.truncated', json('true'))")
    assert 'No complete successful read' in (await send(sid, '/history note.txt'))[1]
    db.execute("UPDATE tool_events SET output_json='malformed'")
    assert 'No complete successful read' in (await send(sid, '/history note.txt'))[1]
    assert len(db.rows('SELECT * FROM tool_events')) == 2


async def test_history_index_is_bounded_and_does_not_expose_contents(client, app, mock_ollama):
    sid, other = await new(client), await new(client)
    db = app.state.db
    await client.patch('/api/config/ez', json={'enabled': True})

    async def send(session, text):
        await client.post(f'/api/sessions/{session}/messages', data={'text': text})
        await finish(app, session)
        return db.messages(session, 1)[0]['content']

    for name in ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt', 'e.txt']:
        (app.state.settings.data_dir / 'workspace' / name).write_text('private excerpt')
        await send(sid, f'Read workspace {name}.')
    receipts = db.rows("SELECT id FROM tool_events ORDER BY ended_at DESC, rowid DESC")
    assert len(receipts) == 7
    index = await send(sid, '/history')
    assert 'Historical' in index and 'unverified' in index and 'private excerpt' not in index
    assert index.count('/history ') == 5 and 'a.txt' not in index
    assert index.index('e.txt') < index.index('f.txt')
    assert receipts[0]['id'] in index and receipts[2]['id'] not in index
    assert 'No complete successful reads' in await send(other, '/history')
    db.execute("UPDATE tool_events SET output_json='malformed' WHERE id=?", (receipts[0]['id'],))
    assert receipts[2]['id'] in await send(sid, '/history')
    assert len(db.rows('SELECT id FROM tool_events')) == 7
    assert not mock_ollama.requests


async def test_history_index_commands_recall_exact_session_receipts(client, app, mock_ollama):
    sid, other = await new(client), await new(client)
    db = app.state.db
    workspace = app.state.settings.data_dir / 'workspace'
    await client.patch('/api/config/ez', json={'enabled': True})

    async def send(session, text, expected='answered'):
        await client.post(f'/api/sessions/{session}/messages', data={'text': text})
        assert (await finish(app, session))['status'] == expected
        return db.messages(session, 1)[0]['content']

    # Keep near-matches in the same index and a newer read of the same path in another session.
    names = ["Zoë's notes [東京] #1.txt", "Zoë's  notes [東京] #1.txt", "Zoe's notes [東京] #1.txt"]
    receipts = {}
    for i, name in enumerate(names):
        (workspace / name).write_text(f'private excerpt {i}')
        await send(sid, f'Read workspace "{name}".', 'completed')
        receipts[name] = db.one("SELECT id, run_id FROM tool_events ORDER BY rowid DESC LIMIT 1")
    (workspace / names[0]).write_text('other session excerpt')
    await send(other, f'Read workspace "{names[0]}".', 'completed')
    (workspace / names[0]).write_text('unread revision')

    index = await send(sid, '/history')
    assert 'Current contents are unverified' in index and 'excerpt 0' not in index
    commands = [line.strip() for line in index.splitlines() if line.startswith('    /history ')]
    assert commands == [f'/history {name}' for name in reversed(names)]
    for command, name in zip(commands, reversed(names), strict=True):
        receipt = receipts[name]
        assert f"{command}\n    " in index and f"Receipt {receipt['id']}" in index
        answer = await send(sid, command)
        assert 'Current contents are unverified' in answer
        assert f"Receipt `{receipt['id']}` · Run `{receipt['run_id']}`" in answer
        assert answer.endswith(f'    {name}\n    private excerpt {names.index(name)}')
        assert 'other session excerpt' not in answer and 'unread revision' not in answer
    assert 'No complete successful read' in await send(other, commands[0])
    assert len(db.rows('SELECT id FROM tool_events')) == len(names) + 1
    assert not mock_ollama.requests
