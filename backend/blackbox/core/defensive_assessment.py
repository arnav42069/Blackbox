"""Correlate operator-approved HTTP observations without dispatching network actions."""
from __future__ import annotations

import asyncio
import json
import time

from pydantic import BaseModel, ConfigDict

from .defensive_http_review import Priorities, _exact_target
from .evidence_policy import compact_facts, response_supports_current_review, validate_reply
from .ollama_client import OllamaError
from .scans import normalized_args
from .scope import Scope, ScopeDenied, ports
from .assessment_route import assessment_route
from .service_inventory import observed_services
from ..storage.db import now, uid
from ..storage.files import clean_text
from ..tools.web import parse_url


class NextEvidence(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    next_endpoint: int


_STUDY = ('Suggest exactly one endpoint from pending_endpoints for the operator to consider next. '
          'Use the numeric index from that list as next_endpoint. Recorded responses and their measured '
          'gaps are background. The choice is advisory and never authorizes or dispatches a request.')
_PRIORITIZE = 'Order every supplied measured gap code exactly once by remediation priority. Consider endpoint counts. Do not add findings, targets or actions.'


def endpoint_key(url):
    target, port = parse_url(url)
    if target.query:
        raise ValueError('Assessment endpoints must be entered without query parameters.')
    return normalized_args('web.inspect', {'url': url})['url'], target.hostname, port


def correlate(observations):
    groups = {}
    for observed in observations:
        for control in observed['controls']:
            if control['status'] not in {'missing', 'needs review'}:
                continue
            group = groups.setdefault(control['code'], {
                'code': control['code'], 'title': control['title'], 'next_step': control['next_step'],
                'sources': [],
            })
            group['sources'].append({'url': observed['url'], 'evidence_id': observed['evidence_id'],
                                     'status': control['status']})
    return list(groups.values())


class DefensiveAssessments:
    def __init__(self, db, ollama, reviews, settings):
        self.db, self.ollama, self.reviews, self.settings = db, ollama, reviews, settings
        self.pending: set[str] = set()

    def _load(self, sid, assessment_id=None):
        if assessment_id is None:
            row = self.db.one('SELECT payload_json FROM defensive_assessments WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 1', (sid,))
        else:
            row = self.db.one('SELECT payload_json FROM defensive_assessments WHERE session_id=? AND id=?', (sid, assessment_id))
        return json.loads(row['payload_json']) if row else None

    def _save(self, sid, state, phase, *, insert=False):
        data = json.dumps(state)
        with self.db.transaction():
            if insert:
                self.db.execute('INSERT INTO defensive_assessments VALUES (?,?,?,?)', (state['id'], sid, state['created_at'], data))
            else:
                self.db.execute('UPDATE defensive_assessments SET payload_json=? WHERE session_id=? AND id=?', (data, sid, state['id']))
            self.db.event(sid, None, 'defensive_assessment_updated', {'assessment_id': state['id'], 'phase': phase})

    def _current(self, sid, state):
        scope = self.reviews._scope(sid)
        return scope is not None and scope[2]['id'] == state['scope_event']

    def _attempts(self, sid, state):
        rows = self.db.rows("""
            SELECT r.id, r.status, json_extract(e.payload_json,'$.content') AS draft,
                   t.id AS tool_id, t.status AS tool_status,
                   json_extract(t.output_json,'$.summary') AS summary, t.exit_code,
                   json_extract(t.output_json,'$.evidence[0].status') AS http_status
            FROM event_journal e JOIN runs r ON r.id=e.run_id
            LEFT JOIN tool_events t ON t.run_id=r.id AND t.tool_name='web.inspect'
            WHERE e.session_id=? AND e.type='user_message'
              AND json_extract(e.payload_json,'$.metadata.defensive_assessment_id')=?
            ORDER BY e.id, t.started_at
        """, (sid, state['id']))
        drafts = {f"Read the HTTP headers at {url} with one HEAD request.": url for url in state['endpoints']}
        latest = {}
        for row in rows:
            url = drafts.get(row['draft'])
            if url:
                latest[url] = dict(run_id=row['id'], run_status=row['status'], tool_id=row['tool_id'],
                                   tool_status=row['tool_status'], summary=row['summary'], http_status=row['http_status'],
                                   exit_code=row['exit_code'])
        return latest

    async def route(self, sid, oid, index, runner, *, require_vpn):
        session = self.db.session(sid)
        Scope(session['scope']).check()
        state = self._require_current(sid, oid)
        if index > len(state['endpoints']):
            raise ValueError('Choose a listed assessment endpoint.')
        if sid in self.pending:
            raise ValueError('Another assessment operation is in progress.')
        self.pending.add(sid)
        try:
            scope = self.reviews._scope(sid)[0]
            result = await assessment_route(state['endpoints'][index - 1], scope, runner, require_vpn=require_vpn)
            self._require_current(sid, oid)
            return result
        finally:
            self.pending.discard(sid)

    def _listener_ports(self, sid, state):
        scope = self.reviews._scope(sid)
        if not scope or scope[2]['id'] != state['scope_event'] or not _exact_target(scope[0]['allowed_targets'], '127.0.0.1'):
            return []
        allowed = sorted(ports(scope[0]['allowed_ports']))
        return allowed if len(allowed) <= 16 else []

    async def listeners(self, sid, oid, runner):
        from .local_listeners import observe_listeners
        state = self._require_current(sid, oid)
        allowed = self._listener_ports(sid, state)
        discover_first = state['phase'] == 'planned' and not state['endpoints']
        if not allowed or (not discover_first and state['phase'] != 'collecting') or sid in self.pending:
            raise ValueError('Local listener discovery requires an active plan and at most 16 approved loopback ports.')
        self.pending.add(sid)
        try:
            result = await observe_listeners(runner, allowed)
            if self._require_current(sid, oid) != state:
                raise ValueError('Assessment changed during listener discovery.')
            receipt = {**result, 'id': uid(), 'observed_at': now(), 'scope_event': state['scope_event'],
                       'allowed_ports': allowed, 'host': '127.0.0.1'}
            state['listener_receipt'] = receipt
            self._save(sid, state, 'listeners')
            return receipt
        finally:
            self.pending.discard(sid)

    def approve_listeners(self, sid, oid, urls):
        state = self._require_current(sid, oid)
        receipt = state.get('listener_receipt') or {}
        if (state['phase'] != 'planned' or state['endpoints'] or not receipt.get('ok') or sid in self.pending):
            raise ValueError('Read the local listener table before approving endpoint observations.')
        if receipt['scope_event'] != state['scope_event'] or now() - receipt['observed_at'] > self.settings.prefs.scan_freshness_seconds:
            raise ValueError('Refresh the local listener table under the current scope.')
        endpoints = []
        for url in urls:
            normalized, host, port = endpoint_key(url.strip())
            if host != '127.0.0.1' or port not in receipt['ports'] or port not in self._listener_ports(sid, state):
                raise ValueError('Select an exact loopback endpoint confirmed by this listener receipt.')
            if normalized in endpoints:
                raise ValueError('Remove duplicate assessment endpoints.')
            endpoints.append(normalized)
        state['endpoints'] = endpoints
        state['phase'] = 'collecting'
        state['windows'].append([now(), None])
        self._save(sid, state, 'collecting')
        return self._snapshot(sid, state)

    def _snapshot(self, sid, state):
        current = self._current(sid, state)
        records = []
        candidates = {}
        if state['report']:
            # Finalized evidence describes a completed historical review. Current scope
            # still gates every operation, including requests using a saved endpoint.
            candidates = {endpoint_key(row['url'])[0]: row for row in state['report']['observations']}
            services = state['report'].get('services') or observed_services(state['report']['observations'])
        else:
            for event_id in state.get('scope_events', [state['scope_event']]):
                attestation = self.db.one("SELECT * FROM event_journal WHERE session_id=? AND id=? AND type='scope_saved'",
                                          (sid, event_id))
                if not attestation or not state['windows']:
                    continue
                key = json.loads(attestation['payload_json'])['scope_key']
                receipt_scope = None
                if state.get('approved_scope'):
                    receipt_scope = (state['approved_scope'], key, attestation)
                elif not current:
                    continue
                rows = self.reviews._eligible(sid, inventory_since=state['created_at'], endpoints=state['endpoints'],
                                              receipt_scope=receipt_scope)
                for row in reversed(rows):
                    dispatched, observed = row['dispatched_at'], row['observed_at']
                    if dispatched is not None and any(start <= dispatched <= observed and (end is None or observed <= end)
                                                      for start, end in state['windows']):
                        records.append(row)
                        url = endpoint_key(row['url'])[0]
                        if current and observed >= time.time() - self.settings.prefs.scan_freshness_seconds:
                            if response_supports_current_review(row['http_status'], observed, cutoff=0):
                                candidates[url] = row
                            else:
                                candidates.pop(url, None)
            services = observed_services(records)
        endpoints = [
            {'index': index, 'url': url, 'observation': candidates.get(url)}
            for index, url in enumerate(state['endpoints'], 1)
        ]
        attempts = self._attempts(sid, state)
        for item in endpoints:
            attempt = attempts.get(item['url'])
            item['attempt'] = attempt
            if item['observation']:
                status = 'completed'
            elif not current or state['phase'] in {'paused', 'cancelled', 'planned'}:
                status = 'blocked'
            elif attempt and (attempt['tool_status'] == 'denied' or attempt['run_status'] in {'blocked', 'denied', 'cancelled', 'interrupted', 'unsupported', 'needs_access', 'checkpointed'}):
                status = 'blocked'
            elif attempt and (attempt['tool_status'] == 'failed' or attempt['run_status'] in {'failed', 'timeout', 'partial'}
                              or (attempt['http_status'] is not None and not 200 <= attempt['http_status'] < 300)):
                status = 'failed'
            else:
                status = 'pending'
            item['status'] = status
        observations = [item['observation'] for item in endpoints if item['observation']]
        return {**state, 'current': current, 'progress': endpoints, 'findings': correlate(observations),
                'services': services, 'listener_ports': self._listener_ports(sid, state),
                'ready': current and state['phase'] == 'collecting' and len(observations) == len(endpoints),
                'busy': sid in self.pending}

    def load(self, sid):
        state = self._load(sid)
        history = self.db.rows(
            "SELECT payload_json FROM defensive_assessments WHERE session_id=? AND json_extract(payload_json,'$.phase')='finalized' "
            "ORDER BY created_at DESC LIMIT 12", (sid,),
        )
        previous_reports = []
        for row in history:
            record = json.loads(row['payload_json'])
            if not state or record['id'] != state['id']:
                previous_reports.append(record['report'])
        return {'assessment': self._snapshot(sid, state) if state else None, 'previous_reports': previous_reports}

    def create(self, sid, objective, urls):
        prior = self._load(sid)
        if sid in self.pending or (prior and self._current(sid, prior) and prior['phase'] not in {'finalized', 'cancelled'}):
            raise ValueError('Finish or cancel the current assessment before creating another.')
        scope = self.reviews._scope(sid)
        if not scope:
            raise ValueError('Attest the exact hosts and ports under Scope first.')
        objective = clean_text(objective).strip()
        if not objective:
            raise ValueError('Enter the purpose of this defensive review.')
        allowed_ports = ports(scope[0]['allowed_ports'])
        endpoints = []
        for url in urls:
            normalized, host, port = endpoint_key(url.strip())
            if not _exact_target(scope[0]['allowed_targets'], host) or port not in allowed_ports:
                raise ValueError('Every endpoint must match an exact host and port in the current authorization.')
            if normalized in endpoints:
                raise ValueError('Remove duplicate assessment endpoints.')
            endpoints.append(normalized)
        state = {'id': uid(), 'objective': objective, 'scope_event': scope[2]['id'],
                 'approved_scope': scope[0], 'scope_events': [scope[2]['id']],
                 'endpoints': endpoints, 'created_at': now(), 'phase': 'planned', 'windows': [],
                 'recommendation': None, 'report': None}
        if not endpoints and not self._listener_ports(sid, state):
            raise ValueError('To start with listener discovery, attest 127.0.0.1 and at most 16 exact ports.')
        self._save(sid, state, 'planned', insert=True)
        return self._snapshot(sid, state)

    def _require_current(self, sid, oid):
        state = self._load(sid, oid)
        latest = self._load(sid)
        if not state or not latest or state['id'] != latest['id'] or not self._current(sid, state):
            raise ValueError('Review the current assessment and authorization before taking this action.')
        return state

    def validate_draft(self, sid, oid, text):
        if not isinstance(oid, str) or self.settings.prefs.mode != 'manual':
            raise ValueError('Assessment requests require Manual mode and a current assessment.')
        state = self._require_current(sid, oid)
        if state['phase'] != 'collecting' or sid in self.pending:
            raise ValueError('Approve or resume the assessment before sending this request.')
        pending = [item for item in self._snapshot(sid, state)['progress'] if not item['observation']]
        url = next((item['url'] for item in pending
                    if text == f"Read the HTTP headers at {item['url']} with one HEAD request."), None)
        if not url:
            raise ValueError('Use the exact draft for a pending approved endpoint.')
        window = len(state['windows'])

        def guard():
            current = self._load(sid, oid)
            if (self.settings.prefs.mode != 'manual' or not current or not self._current(sid, current)
                    or current['phase'] != 'collecting' or len(current['windows']) != window):
                raise ScopeDenied('Assessment collection changed. Prepare a fresh request under current approval.')
            return url

        return guard

    def renew(self, sid, oid):
        state = self._load(sid)
        scope = self.reviews._scope(sid)
        def constraints(value):
            return {key: item for key, item in value.items() if key != 'expires_at'}

        if (not state or state['id'] != oid or state['phase'] not in {'planned', 'paused', 'collecting'}
                or not scope or constraints(state.get('approved_scope', {})) != constraints(scope[0]) or self._current(sid, state)):
            raise ValueError('Re-attest the same scope before continuing this assessment.')
        if state['windows'] and state['windows'][-1][1] is None:
            state['windows'][-1][1] = scope[2]['created_at']
        state['scope_event'] = scope[2]['id']
        state['scope_events'].append(state['scope_event'])
        if state['phase'] != 'planned':
            state['phase'] = 'paused'
        self._save(sid, state, 'renewed')
        return self._snapshot(sid, state)

    def control(self, sid, oid, decision):
        state = self._require_current(sid, oid)
        source = {'approve': {'planned'}, 'pause': {'collecting'}, 'resume': {'paused'},
                  'cancel': {'planned', 'collecting', 'paused'}}
        if sid in self.pending or state['phase'] not in source[decision]:
            raise ValueError('That action is not available in the current assessment phase.')
        if decision == 'approve' and not state['endpoints']:
            raise ValueError('Choose endpoints from the observed listener table first.')
        timestamp = now()
        if decision in {'approve', 'resume'}:
            state['windows'].append([timestamp, None])
            state['phase'] = 'collecting'
        else:
            if state['phase'] == 'collecting':
                state['windows'][-1][1] = timestamp
            state['phase'] = 'paused' if decision == 'pause' else 'cancelled'
        self._save(sid, state, state['phase'])
        return self._snapshot(sid, state)

    async def _ask(self, model, system, facts, schema, *, response_format=None, accept=None):
        started = time.monotonic()
        result, status, attempts = None, 'unavailable', []
        messages = [{'role': 'system', 'content': system},
                    {'role': 'user', 'content': compact_facts(facts)}]
        try:
            async with asyncio.timeout(min(30, self.settings.prefs.max_wall_seconds)):
                for attempt in range(2):
                    response = await self.ollama.chat(
                        model, messages, response_format=response_format or schema.model_json_schema(), temperature=0,
                    )
                    attempts.append({field: response[field] for field in ('prompt_eval_count', 'eval_count')
                                     if isinstance(response, dict) and type(response.get(field)) is int})
                    status = 'rejected'
                    try:
                        result = validate_reply(response, schema)
                    except (AttributeError, TypeError, KeyError, ValueError):
                        correction = 'The previous reply did not match the JSON schema.'
                    else:
                        if accept is None or accept(result):
                            break
                        result = None
                        correction = 'The previous reply did not use the supplied references exactly.'
                    if attempt == 0:
                        messages.append({'role': 'user', 'content': correction +
                                         ' Use only the allowed references and return one object in the supplied format.'})
        except (OllamaError, TimeoutError):
            status = 'unavailable'
        counts = {field: sum(item.get(field, 0) for item in attempts)
                  for field in ('prompt_eval_count', 'eval_count') if any(field in item for item in attempts)}
        return result, {'status': status, 'seconds': round(time.monotonic() - started, 3),
                        'attempts': len(attempts), **counts}

    @staticmethod
    def _receipt_ids(snapshot):
        return [item['observation']['evidence_id'] if item['observation'] else None for item in snapshot['progress']]

    async def analyze(self, sid, oid, model, *, finalize=False):
        state = self._require_current(sid, oid)
        if state['phase'] == 'finalized' and finalize:
            return state['report']
        if sid in self.pending or state['phase'] != 'collecting':
            raise ValueError('Approve or resume collection before requesting model review.')
        snapshot = self._snapshot(sid, state)
        pending = [item['index'] for item in snapshot['progress'] if not item['observation']]
        if finalize and pending:
            raise ValueError('The report needs an approved observation for every listed endpoint.')
        if not finalize and (not pending or len(pending) == len(snapshot['progress'])):
            raise ValueError('Collect a first approved observation with at least one endpoint still pending.')
        signature = self._receipt_ids(snapshot)
        groups = snapshot['findings']
        codes = sorted(group['code'] for group in groups)
        self.pending.add(sid)
        try:
            if finalize and codes:
                schema = Priorities.model_json_schema()
                schema['properties']['priority'].update(minItems=len(codes), maxItems=len(codes))
                schema['properties']['priority']['items']['enum'] = codes
                output, metrics = await self._ask(model, _PRIORITIZE, [
                    {'code': item['code'], 'affected_responses': len(item['sources'])} for item in groups
                ], Priorities, response_format=schema,
                    accept=lambda review: sorted(review.priority) == codes)
                priority = codes
                if output:
                    priority, metrics['status'] = output.priority, 'verified'
            elif finalize:
                priority, metrics = [], {'status': 'no measured gaps', 'seconds': 0}
            else:
                response_schema = NextEvidence.model_json_schema()
                response_schema['properties']['next_endpoint']['enum'] = pending
                listener = state.get('listener_receipt') or {}
                listener_ports = set(listener['ports']) if listener.get('ok') else set()
                endpoints = []
                for item in snapshot['progress']:
                    if item['index'] in pending:
                        url, host, port = endpoint_key(item['url'])
                        endpoints.append({'index': item['index'], 'endpoint': url, 'state': item['status'],
                                          'local_listener_observed': host == '127.0.0.1' and port in listener_ports})
                output, metrics = await self._ask(model, _STUDY, {
                    'recorded_endpoints': [{'index': item['index'], 'endpoint': item['url'],
                                           'receipt': item['observation']['evidence_id'],
                                           'http_status': item['observation']['http_status'],
                                           'gap_codes': [c['code'] for c in item['observation']['controls']
                                                         if c['status'] in {'missing', 'needs review'}]}
                                          for item in snapshot['progress'] if item['observation']],
                    'pending_endpoints': endpoints,
                }, NextEvidence, response_format=response_schema, accept=lambda choice: choice.next_endpoint in pending)
                metrics['measured_gap_codes'] = codes
                if metrics['attempts']:
                    metrics['pending_endpoint_match'] = output is not None
                if output:
                    metrics['status'] = 'verified'
            again = self._require_current(sid, oid)
            if again != state or self._snapshot(sid, again)['progress'] != snapshot['progress']:
                raise ValueError('Authorization or recorded observations changed. Review the current evidence again.')
            if finalize:
                state['phase'] = 'finalized'
                state['windows'][-1][1] = now()
                state['report'] = {
                    'id': state['id'], 'objective': state['objective'], 'finalized_at': now(), 'model': model,
                    'criteria': 'Every selected URL returned a fresh, approved 2xx HEAD response with verifiable headers.',
                    'model_review': metrics, 'priority': priority, 'findings': groups,
                    'services': snapshot['services'], 'listener_receipt': state.get('listener_receipt'),
                    'observations': [item['observation'] for item in snapshot['progress']],
                    'limitations': 'Configurations are measured on the listed HTTP responses. The service inventory covers only the HTTP origins directly confirmed by the listed observations.',
                }
                self._save(sid, state, 'finalized')
                return state['report']
            state['recommendation'] = {'model': model, 'review': metrics,
                                       'endpoint': output.next_endpoint if metrics['status'] == 'verified' else None,
                                       'evidence_ids': signature}
            self._save(sid, state, 'recommendation')
            return state['recommendation']
        finally:
            self.pending.discard(sid)
