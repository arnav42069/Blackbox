import asyncio

from blackbox.core.scope import Scope
from blackbox.storage.db import Database, now, uid
from blackbox.tools.registry import ToolContext
from conftest import call
from test_api import new, finish
from test_host_assessment import HARDWARE, REQUEST, RESOURCES, VERSIONS


async def test_session_consent_is_authenticated_isolated_and_persistent(client, app):
    sid = await new(client)
    path = f'/api/sessions/{sid}/yolo'
    assert (await client.get(path)).json() == {'enabled': False}
    assert (await client.put(path, json={'enabled': True}, headers={'Authorization':'Bearer invalid'})).status_code == 401
    assert (await client.put(path, json={'enabled': 'true'})).status_code == 400
    assert (await client.put(path, json={'enabled': True, 'tools':['anything']})).status_code == 400
    assert (await client.put(path, json={'enabled': True})).json() == {'enabled': True}
    assert (await client.put(path, json={'enabled': True})).json() == {'enabled': True}
    other = await new(client)
    assert (await client.get(f'/api/sessions/{other}/yolo')).json() == {'enabled': False}
    assert (await client.get(f'/api/sessions/{sid}')).json()['yolo_enabled']
    reopened = Database(app.state.db.path, recover=False)
    try:
        assert reopened.local_diagnostic_consent(sid)
        assert not reopened.local_diagnostic_consent(other)
    finally:
        reopened.conn.close()
    assert (await client.put(path, json={'enabled': False})).json() == {'enabled': False}
    assert [e['enabled'] for e in app.state.db.events(sid) if e['type']=='yolo_changed'] == [True,False]


async def test_local_assessment_auto_approvals_link_each_completed_receipt(client, app, mock_ollama, local_check_failures):
    sid = await new(client)
    base = f'/api/sessions/{sid}'
    await client.put(base+'/yolo', json={'enabled':True})
    mock_ollama.replies = [call('host.diagnostics', sections=s) for s in (HARDWARE,VERSIONS,RESOURCES)]
    await client.post(base+'/messages', data={'text':REQUEST})
    assert (await finish(app,sid))['status']=='completed'
    ledger = (await client.get(base+'/tool-events')).json()
    assert len(ledger)==3 and all(r['approval_source']=='automatic' and r['approved']==1 for r in ledger)
    events = app.state.db.events(sid)
    assert not any(e['type']=='approval_required' for e in events)
    for row in ledger:
        linked = [e for e in events if e.get('tool_id') == row['id']]
        decision, = [e for e in linked if e['type']=='approval_decision']
        assert decision['approved'] and decision['source']=='automatic'
        types=[e['type'] for e in linked]
        assert types.index('policy_validated') < types.index('approval_decision') < types.index('tool_started')


async def test_disable_during_active_run_and_deny_unrelated_actions(client, app):
    sid=await new(client)
    path=f'/api/sessions/{sid}'
    reg=app.state.agent.registry
    db=app.state.db
    rid=uid()
    db.execute("INSERT INTO runs VALUES (?,?,?,NULL,'running','{}','{}')",(rid,sid,now()))
    ctx=ToolContext(app.state.settings,db,sid,rid,Scope({}),reg.runner,app.state.agent,require_manual_approval=True)
    await client.put(path+'/yolo',json={'enabled':True})

    async def pending_decision(name,args):
        execution=asyncio.create_task(reg.execute(ctx,name,args))
        async with asyncio.timeout(3):
            while not app.state.agent.approvals:
                await asyncio.sleep(.01)
        receipt,=app.state.agent.approvals
        assert (await client.post(path+'/approvals/'+receipt,json={'approve':False})).status_code==200
        result,_=await execution
        assert result.denied_reason and not result.ok
        assert db.one('SELECT source,approved FROM tool_approval_decisions WHERE tool_id=?',(receipt,))=={'source':'manual','approved':0}

    await pending_decision('artifacts.save',{'filename':'sample.txt','text':'sample'})
    for name,args in [('unknown.tool',{}),('web.inspect',{'url':'http://127.0.0.1/','method':'HEAD'}),('host.diagnostics',{'sections':['shell']})]:
        denied,receipt=await reg.execute(ctx,name,args)
        assert not denied.ok
        assert db.one('SELECT * FROM tool_approval_decisions WHERE tool_id=?',(receipt,)) is None
        assert not any(e['type']=='tool_started' and e.get('tool_id')==receipt for e in db.events(sid))
    await client.put(path+'/yolo',json={'enabled':False})
    await pending_decision('host.diagnostics',{'sections':['memory']})
