import asyncio

import pytest

from blackbox.core.defensive_http_review import controls, measured_headers
from test_api import finish, new


def test_only_final_audited_block_and_allowlisted_headers_are_retained():
    raw = (
        'HTTP/1.1 100 Continue\r\nContent-Security-Policy: old-block\r\n\r\n'
        'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n'
        'X-Content-Type-Options: nosniff\r\nSet-Cookie: sensitive-fixture\r\n\r\n'
    )
    result = controls(measured_headers(raw, 200), 'http')
    assert {item['code']: item['status'] for item in result} == {
        'csp': 'missing', 'framing': 'missing', 'nosniff': 'observed', 'hsts': 'not assessed',
    }
    assert 'sensitive-fixture' not in str(result)
    with pytest.raises(ValueError, match='does not match'):
        measured_headers(raw, 302)


async def test_review_requires_current_scope_and_manual_real_http_provenance(client, app, mock_ollama):
    arrivals = []

    async def respond(reader, writer):
        try:
            headers = await reader.readuntil(b'\r\n\r\n')
            arrivals.append(headers.split(b'\r\n', 1)[0])
            writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nX-Content-Type-Options: nosniff\r\n'
                         b'Content-Length: 0\r\nConnection: close\r\n\r\n')
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    sid, other = await new(client), await new(client)
    route = f'/api/sessions/{sid}'
    report_route = route + '/defensive-http-review'
    async with await asyncio.start_server(respond, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        scope = {'authorization_attested': True, 'allowed_targets': ['127.0.0.1'],
                 'allowed_ports': str(port), 'max_requests_per_run': 1}
        instruction = f'Read the HTTP headers at http://127.0.0.1:{port}/status with one HEAD request.'
        assert (await client.post(route + '/messages', data={'text': instruction})).status_code == 200
        await finish(app, sid)
        assert arrivals == []
        assert not (await client.get(report_route)).json()['observations']
        assert (await client.put(route + '/scope', json=scope)).status_code == 200

        app.state.settings.prefs.mode = 'auto_safe'
        assert (await client.post(route + '/messages', data={'text': instruction})).status_code == 200
        await finish(app, sid)
        assert arrivals == [b'HEAD /status HTTP/1.1']
        assert not (await client.get(report_route)).json()['observations']

        app.state.settings.prefs.mode = 'manual'
        assert (await client.post(route + '/messages', data={'text': instruction})).status_code == 200
        async with asyncio.timeout(5):
            while not app.state.agent.approvals:
                await asyncio.sleep(.01)
        tid, = app.state.agent.approvals
        assert len(arrivals) == 1
        assert (await client.post(route + f'/approvals/{tid}', json={'approve': True})).status_code == 200
        assert (await finish(app, sid))['status'] == 'completed'
        assert arrivals == [b'HEAD /status HTTP/1.1'] * 2
        source, = (await client.get(report_route)).json()['observations']
        assert source['evidence_id'] == tid
        assert (await client.post(f'/api/sessions/{other}/defensive-http-review', json={'evidence_id': tid})).status_code == 400

        mock_ollama.replies = [{'content': '{"priority":["invented-cve","framing"]}'}]
        response = await client.post(report_route, json={'evidence_id': tid})
        assert response.status_code == 200, response.text
        report = response.json()
        assert report['model_prioritization'] == 'rejected'
        assert report['priority'] == ['csp', 'framing']
        assert all(item['code'] != 'invented-cve' for item in report['controls'])
        assert len(arrivals) == 2
        model_requests = len(mock_ollama.requests)
        repeated = (await client.post(report_route, json={'evidence_id': tid})).json()
        assert repeated['id'] == report['id']
        assert len(mock_ollama.requests) == model_requests
        assert len(arrivals) == 2

        # Even re-attesting the same address and port starts a new evidence epoch.
        assert (await client.put(route + '/scope', json=scope)).status_code == 200
        historical = (await client.get(report_route)).json()
        assert historical['observations'] == []
        assert historical['reports'][0]['current'] is False
        assert historical['reports'][0]['id'] == report['id']
        assert (await client.post(report_route, json={'evidence_id': tid})).status_code == 400
