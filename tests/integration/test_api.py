import asyncio
import base64
import json

import httpx
import pytest

from conftest import call


async def new(client):
    r=await client.post('/api/sessions', json={'model':'fixture:4b'})
    assert r.status_code==200, r.text
    return r.json()['id']


async def finish(app,sid):
    await app.state.agent.tasks[sid]
    return app.state.db.session(sid)


async def test_chat_tool_image_persistence(client,app,mock_ollama,png):
    sid=await new(client)
    mock_ollama.replies=[call('host.preflight'), {'role':'assistant','content':'Verified fixture host evidence'}]
    r=await client.post(f'/api/sessions/{sid}/messages', data={'text':'Check this screenshot and host tools'}, files={'images':('screen.png',png,'image/png')})
    assert r.status_code==200, r.text
    assert (await finish(app,sid))['status']=='completed'
    assert base64.b64decode(mock_ollama.vision_requests[0]['messages'][0]['images'][0])[:8]==b'\x89PNG\r\n\x1a\n'
    assert mock_ollama.requests[0]['tools']
    tool_message=mock_ollama.requests[1]['messages'][-1]
    assert tool_message['role']=='tool' and tool_message['tool_name']=='host.preflight'
    assert json.loads(tool_message['content'])['evidence'][0]['os']=='Linux'
    state=(await client.get(f'/api/sessions/{sid}')).json()
    assert state['messages'][-1]['content'].startswith('Verified fixture host evidence')
    aid=state['messages'][0]['attachment_ids'][0]
    img=await client.get(f'/api/sessions/{sid}/attachments/{aid}')
    assert img.status_code==200 and img.headers['content-type']=='image/png'
    sid2=await new(client)
    assert (await client.get(f'/api/sessions/{sid2}/attachments/{aid}')).status_code==404
    assert (await client.delete(f'/api/sessions/{sid}')).status_code==200
    assert not list((app.state.settings.data_dir/'attachments').iterdir())


async def test_auth_host_origin(app):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://127.0.0.1:8765') as c:
        assert (await c.get('/api/health')).status_code==200
        assert (await c.get('/api/sessions')).status_code==403
        assert (await c.get('/api/sessions',headers={'Origin':'http://evil.test'})).status_code==403
        assert (await c.get('/api/sessions',headers={'Origin':'http://127.0.0.1:8765'})).status_code==401
        assert (await c.get('/api/sessions/x/events',headers={'Origin':'http://127.0.0.1:8765'})).status_code==401
        assert (await c.get('/api/health',headers={'Host':'evil.test'})).status_code==403


async def test_pair_one_use(client,app):
    assert (await client.post('/api/pair',json={'token':'bad'})).status_code==401
    r=await client.get('/api/config',headers={'Origin':'http://evil.test'})
    assert r.status_code==403
    # Browser GETs cannot set the forbidden Origin header. Custom header is same-origin/CORS protected.
    headers=dict(client.headers)
    headers.pop('origin')
    headers['X-BlackBox-Origin']='http://127.0.0.1:8765'
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://127.0.0.1:8765',headers=headers) as c:
        assert (await c.get('/api/config')).status_code==200


async def test_scope_denial_logged(client,app,mock_ollama):
    sid=await new(client)
    r=await client.put(f'/api/sessions/{sid}/scope',json={'authorization_attested':True,'allowed_targets':['127.0.0.1/32'],'allowed_ports':'80'})
    assert r.status_code==200
    mock_ollama.replies=[call('web.inspect',url='http://8.8.8.8/')]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'Inspect target'})
    assert (await finish(app,sid))['status']=='denied'
    events=app.state.db.events(sid)
    assert any(e['type']=='tool_denied' for e in events)
    assert app.state.db.messages(sid)[-1]['content'].startswith('Action denied')


async def test_malformed_repair(client,app,mock_ollama):
    sid=await new(client)
    mock_ollama.replies=[{'content':'','tool_calls':[{'function':{'name':'host.preflight','arguments':'{invalid'}}]},call('host.preflight'),{'content':'repaired'}]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'preflight'})
    assert (await finish(app,sid))['status']=='completed'
    assert len(mock_ollama.requests)==3


async def test_no_vision_preserves_transaction(client,app,mock_ollama,png):
    mock_ollama.vision=False
    sid=await new(client)
    r=await client.post(f'/api/sessions/{sid}/messages',data={'text':'Look'},files={'images':('a.png',png,'image/png')})
    assert r.status_code==400
    assert not app.state.db.messages(sid)
    assert not list((app.state.settings.data_dir/'attachments').iterdir())


async def test_bad_image_cleanup(client,app,png):
    sid=await new(client)
    r=await client.post(f'/api/sessions/{sid}/messages',data={'text':'Look'},files=[('images',('good.png',png,'image/png')),('images',('bad.png',b'not image','image/png'))])
    assert r.status_code==400
    assert not app.state.db.messages(sid)
    assert not list((app.state.settings.data_dir/'attachments').iterdir())


async def test_manual_approval_and_cancel(client,app,mock_ollama):
    app.state.settings.prefs.mode='manual'
    sid=await new(client)
    mock_ollama.replies=[call('host.preflight'),{'content':'approved'}]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'preflight'})
    for _ in range(50):
        if app.state.agent.approvals:
            break
        await asyncio.sleep(.01)
    tid=next(iter(app.state.agent.approvals))
    assert (await client.post(f'/api/sessions/{sid}/messages',data={'text':'race'})).status_code==409
    assert (await client.post(f'/api/sessions/{sid}/approvals/{tid}',json={'approve':True})).status_code==200
    assert (await finish(app,sid))['status']=='completed'
    mock_ollama.replies=[call('host.preflight')]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'preflight'})
    await asyncio.sleep(.02)
    assert (await client.post(f'/api/sessions/{sid}/cancel')).status_code==200
    assert app.state.db.session(sid)['status']=='cancelled'
    assert not app.state.agent.approvals


async def test_offline_is_actionable(client,app,mock_ollama):
    mock_ollama.unavailable=True
    assert (await client.get('/api/health')).status_code==200
    assert not (await client.get('/api/preflight')).json()['ollama']['connected']
    sid=await new(client)
    assert (await client.post(f'/api/sessions/{sid}/messages',data={'text':'hi'})).status_code==503


async def test_multiple_calls_and_budget(client,app,mock_ollama):
    sid=await new(client)
    app.state.settings.prefs.max_tool_calls=1
    mock_ollama.replies=[{'content':'','tool_calls':call('host.preflight')['tool_calls']*2}]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'Check twice'})
    assert (await finish(app,sid))['status']=='failed'
    assert len(app.state.db.rows('SELECT * FROM tool_events'))==1
    assert any('budget exhausted' in e.get('message','') for e in app.state.db.events(sid))


async def test_two_concurrent_sends_only_start_one_run(client,app,mock_ollama):
    sid=await new(client)
    app.state.settings.prefs.mode='manual'
    mock_ollama.replies=[call('host.preflight')]
    results=await asyncio.gather(*[client.post(f'/api/sessions/{sid}/messages',data={'text':'preflight'}) for _ in range(2)])
    assert sorted(r.status_code for r in results)==[200,409]
    assert len(app.state.db.rows('SELECT * FROM runs'))==1
    await app.state.agent.cancel(sid)


async def test_invalid_scope_and_unknown_shell_are_denied(client,app,mock_ollama):
    sid=await new(client)
    r=await client.put(f'/api/sessions/{sid}/scope',json={'authorization_attested':False,'allowed_targets':['127.0.0.1']})
    assert r.status_code==400
    mock_ollama.replies=[call('system.shell',command='id')]
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'test unknown tool'})
    assert (await finish(app,sid))['status']=='denied'
    assert 'Unregistered' in app.state.db.messages(sid)[-1]['content']


async def test_retry_reuses_images_under_current_policy(client,app,mock_ollama,png):
    sid=await new(client)
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'Look'},files={'images':('a.png',png,'image/png')})
    await finish(app,sid)
    first=app.state.db.messages(sid)[0]
    assert (await client.post(f'/api/sessions/{sid}/retry')).status_code==200
    assert (await finish(app,sid))['status']=='completed'
    users=[m for m in app.state.db.messages(sid) if m['role']=='user']
    assert len(users)==2 and users[-1]['attachment_ids']==first['attachment_ids']
    assert len(list((app.state.settings.data_dir/'attachments').iterdir()))==1


async def test_prompt_credentials_are_not_forwarded(client,app,mock_ollama):
    sid=await new(client)
    await client.post(f'/api/sessions/{sid}/messages',data={'text':'Explain password=do-not-forward without using it'})
    await finish(app,sid)
    assert 'do-not-forward' not in mock_ollama.requests[0]['messages'][1]['content']


async def test_old_images_are_not_loaded_for_every_followup(client,app):
    from blackbox.storage.db import now,uid
    sid=await new(client)
    aid=uid()
    # A missing old file detects any eager read of discarded historical images.
    app.state.db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',(aid,sid,'/nonexistent/old-image.png','image/png','64x64',100,now()))
    app.state.db.message(sid,'user','Earlier image',attachments=[aid])
    app.state.db.message(sid,'assistant','Earlier image described')
    app.state.db.message(sid,'user','Text followup')
    history=await app.state.agent.history(sid)
    assert not any(m.get('images') or '_attachment_ids' in m for m in history)


@pytest.mark.parametrize('redirected', [False, True])
async def test_delete_session_artifact_scope(client, app, tmp_path, redirected):
    sid = await new(client)
    retained = await new(client)
    folder = app.state.settings.data_dir/'artifacts'
    if redirected:
        folder.rename(tmp_path/'outside')
        folder.symlink_to(tmp_path/'outside', target_is_directory=True)
    for session_id in (sid, retained):
        (folder/session_id).mkdir(exist_ok=True)
        (folder/session_id/'report.txt').write_text('keep')
    assert (await client.delete(f'/api/sessions/{sid}')).status_code == 200
    assert app.state.db.session(sid) is None
    assert app.state.db.session(retained) is not None
    assert (folder/sid/'report.txt').exists() == redirected
    assert (folder/retained/'report.txt').read_text() == 'keep'


@pytest.mark.parametrize('redirected', [False, True])
async def test_delete_session_attachment_scope(client, app, tmp_path, redirected):
    from blackbox.storage.db import uid, now

    sid, retained = await new(client), await new(client)
    folder = app.state.settings.data_dir/'attachments'
    if redirected:
        folder.rename(tmp_path/'external')
        folder.symlink_to(tmp_path/'external', target_is_directory=True)
    shared = folder/(uid() + '.png')
    owned = folder/(uid() + '.jpg')
    unrelated = tmp_path/(uid() + '.png')
    orphan = folder/(uid() + '.png')
    for path in (shared, owned, unrelated, orphan):
        path.write_bytes(b'image')
    for path in (shared, owned, unrelated):
        app.state.db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',
                             (path.stem, sid, str(path), 'image/jpeg' if path == owned else 'image/png', '1x1', 5, now()))
    app.state.db.execute('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',
                         (uid(), retained, str(shared), 'image/png', '1x1', 5, now()))
    assert (await client.delete(f'/api/sessions/{sid}')).status_code == 200
    assert owned.exists() == redirected
    for path in (shared, unrelated, orphan):
        assert path.read_bytes() == b'image'


@pytest.mark.parametrize('change', ['missing', 'other session', 'redirected', 'truncated', 'missing row'])
async def test_current_image_unavailable(client, app, png, tmp_path, change):
    from blackbox.storage import images

    sid = await new(client)
    db = app.state.db
    owner = await new(client) if change == 'other session' else sid
    aid, path = images.store(app.state.settings, db, owner, images.normalize(png))
    db.message(sid, 'user', 'Current image', attachments=[aid])
    if change == 'missing':
        path.unlink()
    elif change == 'missing row':
        db.execute('DELETE FROM attachments WHERE id=?', (aid,))
    elif change == 'redirected':
        path.rename(tmp_path/'other.png')
        path.symlink_to(tmp_path/'other.png')
    elif change == 'truncated':
        path.write_bytes(b'broken')
    with pytest.raises(images.AttachmentUnavailable, match='Attach it again'):
        await app.state.agent.history(sid)
    preview = await client.get(f'/api/sessions/{sid}/attachments/{aid}')
    assert preview.status_code == 404
    assert preview.json() == {'error': {'code': 'NOT_FOUND', 'message': 'Attachment not found', 'details': {}}}


@pytest.mark.parametrize('fmt', ['PNG', 'JPEG'])
async def test_attachment_preview_matches_normalized_bytes(client, app, fmt):
    import io
    from PIL import Image
    from blackbox.storage import images

    sid = await new(client)
    buffer = io.BytesIO()
    Image.new('RGB', (12, 12), 'blue').save(buffer, format=fmt)
    normalized = images.normalize(buffer.getvalue())
    aid, _ = images.store(app.state.settings, app.state.db, sid, normalized)
    response = await client.get(f'/api/sessions/{sid}/attachments/{aid}')
    assert response.status_code == 200
    assert response.content == normalized[0]
    assert response.headers['content-type'] == normalized[1]
    assert 'no-store' in response.headers['cache-control']


@pytest.mark.parametrize('swap_at_commit', [False, True])
async def test_failed_image_upload_can_be_retried(client, app, mock_ollama, png, tmp_path, monkeypatch, swap_at_commit):
    sid = await new(client)
    db = app.state.db
    folder = app.state.settings.data_dir/'attachments'
    original = tmp_path/'original'
    outside = tmp_path/'outside'
    outside.mkdir()
    before = db.events(sid)

    def redirect():
        folder.rename(original)
        folder.symlink_to(outside, target_is_directory=True)

    async def send():
        return await client.post(f'/api/sessions/{sid}/messages', data={'text':'Describe the image'},
                                 files={'images':('screen.png', png, 'image/png')})

    with monkeypatch.context() as patch:
        if swap_at_commit:
            event = db.event

            def swap_after_event(*args, **kwargs):
                result = event(*args, **kwargs)
                redirect()
                return result

            patch.setattr(db, 'event', swap_after_event)
        else:
            redirect()
        response = await send()
    assert response.status_code == 400
    assert response.json()['error']['message'] == 'Image storage unavailable. Check local storage and try again.'
    assert str(tmp_path) not in response.text
    assert not list(outside.iterdir()) and not list(original.iterdir())
    assert not db.messages(sid) and db.events(sid) == before
    assert not db.rows('SELECT id FROM runs WHERE session_id=?', (sid,))
    assert not db.rows('SELECT id FROM attachments WHERE session_id=?', (sid,))
    assert db.session(sid)['status'] == 'idle'
    assert sid not in app.state.agent.tasks
    assert not mock_ollama.vision_requests
    folder.unlink()
    original.rename(folder)
    mock_ollama.replies = [{'role':'assistant','content':'Image received.'}]
    assert (await send()).status_code == 200
    assert (await finish(app, sid))['status'] == 'completed'
    assert len([m for m in db.messages(sid) if m['role'] == 'user']) == 1
    assert len(mock_ollama.vision_requests) == 1


@pytest.mark.parametrize('failure', ['sync', 'close'])
async def test_upload_directory_io_outcome(client, app, mock_ollama, png, monkeypatch, failure):
    import os
    import stat
    from blackbox.storage import images

    sid = await new(client)
    db = app.state.db
    mock_ollama.replies = [{'role':'assistant','content':'Image received.'}]
    triggered = []

    class DirectoryFault:
        def __getattr__(self, key):
            return getattr(os, key)

        def fsync(self, fd):
            if failure == 'sync' and stat.S_ISDIR(os.fstat(fd).st_mode):
                triggered.append('sync')
                raise OSError('private sync diagnostic')
            os.fsync(fd)

        def close(self, fd):
            os.close(fd)
            if failure == 'close' and not triggered:
                triggered.append('close')
                raise OSError('private close diagnostic')

    with monkeypatch.context() as patch:
        patch.setattr(images, 'os', DirectoryFault())
        response = await client.post(f'/api/sessions/{sid}/messages', data={'text':'Describe image'},
                                     files={'images':('screen.png', png, 'image/png')})
    assert triggered == [failure]
    assert 'private' not in response.text
    if failure == 'sync':
        assert response.status_code == 400
        assert not db.messages(sid)
        assert not list((app.state.settings.data_dir/'attachments').iterdir())
        assert db.session(sid)['status'] == 'idle'
        assert not mock_ollama.vision_requests
    else:
        assert response.status_code == 200
        assert (await finish(app, sid))['status'] == 'completed'
        assert len(mock_ollama.vision_requests) == 1


@pytest.mark.parametrize('failure', ['invalid', 'oversized', 'field', 'single'])
async def test_image_validation_identifies_position(client, app, mock_ollama, png, failure, monkeypatch):
    from blackbox.storage.images import MAX_BYTES

    sid = await new(client)

    async def unexpected_check(*args, **kwargs):
        pytest.fail('Model service called before upload validation')

    monkeypatch.setattr(app.state.ollama, 'capabilities', unexpected_check)
    monkeypatch.setattr(app.state.ollama, 'vision_model', unexpected_check)
    name = 'sensitive-name.png'
    bad = (name, b'bad image', 'image/png')
    status, reason = 400, 'Invalid or unsafe image contents'
    if failure == 'oversized':
        bad = (name, b'x' * (MAX_BYTES + 1), 'image/png')
        status, reason = 413, 'Image exceeds 8 MiB'
    elif failure == 'field':
        bad = (None, 'not a file')
        reason = 'Images must be multipart file uploads'
    parts = [('images', bad)]
    if failure != 'single':
        parts.insert(0, ('images', (name, png, 'image/png')))
        reason = 'Image 2 of 2. ' + reason
    response = await client.post(f'/api/sessions/{sid}/messages', files=parts)
    assert response.status_code == status
    assert response.json()['error']['message'] == reason
    assert name not in response.text
    assert not app.state.db.messages(sid)
    assert not list((app.state.settings.data_dir/'attachments').iterdir())
    assert not mock_ollama.vision_requests


@pytest.mark.parametrize('cancel', [False, True])
async def test_history_image_work_is_ordered_and_cancellable(client, app, monkeypatch, cancel):
    import threading
    from blackbox.storage import images

    sid = await new(client)
    db = app.state.db
    settings = app.state.settings
    data = [b'first', b'second']
    ids = [images.store(settings, db, sid, (item, 'image/png', (1, 1)))[0] for item in data]
    db.message(sid, 'user', 'Compare images', attachments=ids)
    loop = asyncio.get_running_loop()
    caller = threading.get_ident()
    started = asyncio.Event()
    release = threading.Event()
    finished = asyncio.Event()
    seen = []
    original = images.read_attachment

    def held_read(settings, row):
        assert threading.get_ident() != caller
        seen.append(row['id'])
        loop.call_soon_threadsafe(started.set)
        try:
            assert release.wait(5)
            return original(settings, row)
        finally:
            loop.call_soon_threadsafe(finished.set)

    monkeypatch.setattr(images, 'read_attachment', held_read)
    task = asyncio.create_task(app.state.agent.history(sid))
    try:
        await asyncio.wait_for(started.wait(), 3)
        assert seen == ids[:1]
        if cancel:
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
    finally:
        release.set()
    await asyncio.wait_for(finished.wait(), 3)
    if cancel:
        assert seen == ids[:1]
    else:
        history = await task
        assert seen == ids
        assert [base64.b64decode(item) for item in history[-1]['images']] == data


async def test_model_change_during_send_preserves_new_selection(client, app, monkeypatch):
    sid = await new(client)
    db = app.state.db

    async def switch_model(model):
        assert model == 'fixture:4b'
        db.execute('UPDATE sessions SET model=? WHERE id=?', ('alternate:4b', sid))

    monkeypatch.setattr(app.state.ollama, 'capabilities', switch_model)
    response = await client.post(f'/api/sessions/{sid}/messages', data={'text':'pending'})
    assert response.status_code == 409
    assert 'Session model changed' in response.json()['error']['message']
    assert db.session(sid)['model'] == 'alternate:4b'
    assert not db.messages(sid)
    assert not db.rows('SELECT id FROM runs WHERE session_id=?', (sid,))


@pytest.mark.parametrize('stage', ['capabilities', 'vision_model'])
async def test_retry_refuses_changed_model(client, app, monkeypatch, stage):
    sid = await new(client)
    db = app.state.db
    db.message(sid, 'user', 'original', attachments=['original-image'])
    before = db.messages(sid)

    async def switch(model):
        assert model == 'fixture:4b'
        db.execute('UPDATE sessions SET model=? WHERE id=?', ('alternate:4b', sid))

    monkeypatch.setattr(app.state.ollama, stage, switch)
    response = await client.post(f'/api/sessions/{sid}/retry')
    assert response.status_code == 409
    assert 'Session model changed' in response.json()['error']['message']
    assert db.messages(sid) == before
    assert db.session(sid)['model'] == 'alternate:4b'
    assert not db.rows('SELECT id FROM runs WHERE session_id=?', (sid,))


@pytest.mark.parametrize('same_session', [True, False])
async def test_retry_tracks_message_identity_during_validation(client, app, mock_ollama, monkeypatch, same_session):
    sid = await new(client)
    target = sid if same_session else await new(client)
    db = app.state.db
    original = db.message(sid, 'user', 'repeat')
    capabilities = app.state.ollama.capabilities
    added = []

    async def concurrent_turn(model):
        if not added:
            added.append(db.message(target, 'user', 'repeat'))
            db.message(target, 'assistant', 'newer answer')
        return await capabilities(model)

    monkeypatch.setattr(app.state.ollama, 'capabilities', concurrent_turn)
    mock_ollama.replies = [{'role':'assistant', 'content':'retried'}]
    response = await client.post(f'/api/sessions/{sid}/retry')
    if same_session:
        assert response.status_code == 409
        assert 'last message changed' in response.json()['error']['message']
        assert [m['id'] for m in db.messages(sid) if m['role'] == 'user'] == [original, *added]
        assert db.messages(sid)[-1]['content'] == 'newer answer'
        assert not db.rows('SELECT id FROM runs WHERE session_id=?', (sid,))
    else:
        assert response.status_code == 200
        assert (await finish(app, sid))['status'] == 'completed'
        assert db.latest_user_message(target)['id'] == added[0]


@pytest.mark.parametrize('retry', [False, True])
async def test_stale_model_before_submission(client, app, mock_ollama, monkeypatch, retry):
    sid = await new(client)
    db = app.state.db
    db.message(sid, 'user', 'original')
    before = db.messages(sid)

    async def send(model):
        body = {'expected_model': model}
        if retry:
            return await client.post(f'/api/sessions/{sid}/retry', json=body)
        return await client.post(f'/api/sessions/{sid}/messages', data={**body, 'text':'new'})

    async def unexpected(*args):
        pytest.fail('stale request reached the model service')

    with monkeypatch.context() as patch:
        patch.setattr(app.state.ollama, 'capabilities', unexpected)
        rejected = await send('private-model:4b')
    assert rejected.status_code == 409
    assert rejected.json()['error']['code'] == 'SESSION_CHANGED'
    assert 'private-model' not in rejected.text
    assert db.messages(sid) == before
    assert not db.events(sid)
    mock_ollama.replies = [{'role':'assistant','content':'done'}]
    assert (await send('fixture:4b')).status_code == 200
    assert (await finish(app, sid))['status'] == 'completed'


async def test_retry_checks_reviewed_id_before_model_work(client, app, mock_ollama, monkeypatch):
    sid = await new(client)
    db = app.state.db
    endpoint = f'/api/sessions/{sid}'
    assert (await client.get(endpoint)).json()['latest_user_message_id'] is None
    older = db.message(sid, 'user', 'same text')
    latest = db.message(sid, 'user', 'same text')
    with db.transaction():
        for _ in range(101):
            db.message(sid, 'assistant', 'progress')
    snapshot = (await client.get(endpoint)).json()
    assert snapshot['latest_user_message_id'] == latest
    assert not any(m['role'] == 'user' for m in snapshot['messages'])

    async def unexpected(*args):
        pytest.fail('stale retry reached model checks')

    async def retry(mid):
        return await client.post(endpoint + '/retry', json={
            'expected_model': 'fixture:4b', 'expected_message_id': mid,
        })

    with monkeypatch.context() as patch:
        patch.setattr(app.state.ollama, 'capabilities', unexpected)
        for mid in (None, older):
            result = await retry(mid)
            assert result.status_code == 409
            assert result.json()['error']['code'] == 'SESSION_CHANGED'
            assert latest not in result.text and 'same text' not in result.text
    assert not db.events(sid)
    assert db.latest_user_id(sid) == latest
    mock_ollama.replies = [{'role':'assistant', 'content':'done'}]
    assert (await retry(latest)).status_code == 200
    assert (await finish(app, sid))['status'] == 'completed'
