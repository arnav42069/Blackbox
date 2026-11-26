import asyncio

from test_api import finish, new


async def test_assessment_draft_requires_exact_pending_url_and_manual_mode(client, app):
    sid = await new(client)
    route = f'/api/sessions/{sid}'
    assessment = route + '/defensive-assessment'
    arrivals = []

    async def fixture(reader, writer):
        arrivals.append(await reader.read(100))
        writer.close()
        await writer.wait_closed()

    async with await asyncio.start_server(fixture, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        prefix = f'http://127.0.0.1:{port}'
        scope = {'authorization_attested': True, 'allowed_targets': ['127.0.0.1'],
                 'allowed_ports': str(port), 'max_requests_per_run': 1}
        assert (await client.put(route + '/scope', json=scope)).status_code == 200
        plan = (await client.post(assessment, json={
            'objective': 'Read measured response headers', 'endpoints': [prefix+'/first', prefix+'/second'],
        })).json()
        action = {'assessment_id': plan['id']}
        assert (await client.post(assessment+'/approve', json=action)).status_code == 200
        draft = {**action, 'text': f'Read the HTTP headers at {prefix}/first with one HEAD request.'}
        assert (await client.post(route+'/messages', data=draft)).status_code == 400

        app.state.settings.prefs.mode = 'manual'
        wrong = {**draft, 'text': draft['text'].replace('/first', '/other')}
        assert (await client.post(route+'/messages', data=wrong)).status_code == 400
        assert (await client.post(route+'/messages', data=draft)).status_code == 200
        async with asyncio.timeout(5):
            while not app.state.agent.approvals:
                await asyncio.sleep(.01)
        evidence, = app.state.agent.approvals
        assert (await client.post(route+f'/approvals/{evidence}', json={'approve': False})).status_code == 200
        await finish(app, sid)
        assert arrivals == []
        history = await app.state.agent.history(sid)
        assert all('defensive_assessment_id' not in item for item in history)

        assert (await client.post(assessment+'/pause', json=action)).status_code == 200
        assert (await client.post(route+'/retry')).status_code == 400
        assert (await client.post(assessment+'/resume', json=action)).status_code == 200
        app.state.settings.prefs.mode = 'auto_safe'
        assert (await client.post(route+'/retry')).status_code == 400
        assert arrivals == []


async def test_pause_invalidates_outstanding_tool_approval_after_resume(client, app, unused_tcp_port):
    sid = await new(client)
    route = f'/api/sessions/{sid}'
    assessment = route + '/defensive-assessment'
    arrivals = []

    async def handle(reader, writer):
        arrivals.append(await reader.read(100))
        writer.close()
        await writer.wait_closed()

    async with await asyncio.start_server(handle, '127.0.0.1', unused_tcp_port):
        app.state.settings.prefs.mode = 'manual'
        url = f'http://127.0.0.1:{unused_tcp_port}/'
        scope = {'authorization_attested': True, 'allowed_targets': ['127.0.0.1'],
                 'allowed_ports': str(unused_tcp_port), 'max_requests_per_run': 1}
        assert (await client.put(route + '/scope', json=scope)).is_success
        plan = (await client.post(assessment, json={'objective': 'Review headers', 'endpoints': [url, url+'other']})).json()
        action = {'assessment_id': plan['id']}
        assert (await client.post(assessment+'/approve', json=action)).is_success
        draft = {**action, 'text': f'Read the HTTP headers at {url} with one HEAD request.'}
        assert (await client.post(route+'/messages', data=draft)).is_success
        async with asyncio.timeout(5):
            while not app.state.agent.approvals:
                await asyncio.sleep(.01)
        tool_id, = app.state.agent.approvals
        for change in ('pause', 'resume'):
            assert (await client.post(assessment+'/'+change, json=action)).is_success
        assert (await client.post(route+f'/approvals/{tool_id}', json={'approve': True})).is_success
        await finish(app, sid)
        state = (await client.get(assessment)).json()['assessment']
        assert state['services'] == [] and not arrivals
        assert state['progress'][0]['attempt']['tool_status'] == 'denied'
        assert state['progress'][0]['status'] == 'blocked'
