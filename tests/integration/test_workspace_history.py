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
