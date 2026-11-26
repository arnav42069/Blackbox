"""Correlate operator-approved HTTP observations without dispatching network actions."""
from __future__ import annotations

import asyncio
import json
import time

from pydantic import BaseModel, ConfigDict, Field

from .defensive_http_review import Priorities, _exact_target
from .ollama_client import OllamaError
from .scans import normalized_args
from .scope import ports
from ..storage.db import now, uid
from ..storage.files import clean_text
from ..tools.web import parse_url


class NextEvidence(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    next_endpoint: int
    observed_gaps: list[str] = Field(max_length=4)


_STUDY = """Choose one endpoint number from pending_endpoint_numbers. In observed_gaps,
copy the union of the gap_codes arrays in recorded_endpoints. Every distinct code belongs
in the answer even if its recorded endpoint does not need more work. Do not infer a gap
from an HTTP status, and never add a target, action or finding.

Example input: {"recorded_endpoints":[{"index":1,"gap_codes":["nosniff"]},
{"index":2,"gap_codes":["framing","nosniff"]}],"pending_endpoint_numbers":[3,4],
"distinct_gap_count":2}
Example answer: {"next_endpoint":3,"observed_gaps":["nosniff","framing"]}
"""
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

    def _snapshot(self, sid, state):
        current = self._current(sid, state)
        candidates = {}
        if current and state['report']:
            candidates = {endpoint_key(row['url'])[0]: row for row in state['report']['observations']}
        elif current and state['windows']:
            for row in self.reviews._eligible(sid):
                try:
                    key, _, _ = endpoint_key(row['url'])
                except ValueError:
                    continue
                # Keep the first still-eligible receipt for each exact URL in an approved window.
                dispatched = row['dispatched_at']
                observed = row['observed_at']
                if dispatched is not None and any(
                    start <= dispatched <= observed and (end is None or observed <= end)
                    for start, end in state['windows']
                ):
                    candidates[key] = row
        endpoints = [
            {'index': index, 'url': url, 'observation': candidates.get(url)}
            for index, url in enumerate(state['endpoints'], 1)
        ]
        observations = [item['observation'] for item in endpoints if item['observation']]
        return {**state, 'current': current, 'progress': endpoints, 'findings': correlate(observations),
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
                 'endpoints': endpoints, 'created_at': now(), 'phase': 'planned', 'windows': [],
                 'recommendation': None, 'report': None}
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
        if not any(text == f"Read the HTTP headers at {item['url']} with one HEAD request." for item in pending):
            raise ValueError('Use the exact draft for a pending approved endpoint.')

    def control(self, sid, oid, decision):
        state = self._require_current(sid, oid)
        source = {'approve': {'planned'}, 'pause': {'collecting'}, 'resume': {'paused'},
                  'cancel': {'planned', 'collecting', 'paused'}}
        if sid in self.pending or state['phase'] not in source[decision]:
            raise ValueError('That action is not available in the current assessment phase.')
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

    async def _ask(self, model, system, facts, schema, *, response_format=None):
        start = time.monotonic()
        result, status, metrics = None, 'unavailable', {}
        try:
            async with asyncio.timeout(min(30, self.settings.prefs.max_wall_seconds)):
                response = await self.ollama.chat(
                    model, [{'role': 'system', 'content': system}, {'role': 'user', 'content': json.dumps(facts)}],
                    response_format=response_format or schema.model_json_schema(), temperature=0,
                )
            metrics = {field: response[field] for field in ('prompt_eval_count', 'eval_count')
                       if type(response.get(field)) is int}
            status = 'rejected'
            result = schema.model_validate_json(response['message']['content'])
        except (AttributeError, TypeError, KeyError, ValueError, OllamaError, TimeoutError):
            pass
        return result, {'status': status, 'seconds': round(time.monotonic() - start, 3), **metrics}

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
                output, metrics = await self._ask(model, _PRIORITIZE, [
                    {'code': item['code'], 'affected_responses': len(item['sources'])} for item in groups
                ], Priorities)
                priority = codes
                if output and len(output.priority) == len(codes) and set(output.priority) == set(codes):
                    priority, metrics['status'] = output.priority, 'verified'
            elif finalize:
                priority, metrics = [], {'status': 'no measured gaps', 'seconds': 0}
            else:
                response_schema = NextEvidence.model_json_schema()
                response_schema['properties']['next_endpoint']['enum'] = pending
                response_schema['properties']['observed_gaps'].update(minItems=len(codes), maxItems=len(codes))
                response_schema['properties']['observed_gaps']['items']['enum'] = ['csp', 'framing', 'nosniff', 'hsts']
                output, metrics = await self._ask(model, _STUDY, {
                    'recorded_endpoints': [{'index': item['index'], 'http_status': item['observation']['http_status'],
                                           'gap_codes': [c['code'] for c in item['observation']['controls'] if c['next_step']]}
                                          for item in snapshot['progress'] if item['observation']],
                    'pending_endpoint_numbers': pending, 'distinct_gap_count': len(codes),
                }, NextEvidence, response_format=response_schema)
                if output:
                    metrics['pending_endpoint_match'] = output.next_endpoint in pending
                    metrics['observed_gaps_match'] = sorted(output.observed_gaps) == codes
                    if metrics['pending_endpoint_match'] and metrics['observed_gaps_match']:
                        metrics['status'] = 'verified'
            again = self._require_current(sid, oid)
            if again != state or self._receipt_ids(self._snapshot(sid, again)) != signature:
                raise ValueError('Authorization or recorded observations changed. Review the current evidence again.')
            if finalize:
                state['phase'] = 'finalized'
                state['windows'][-1][1] = now()
                state['report'] = {
                    'id': state['id'], 'objective': state['objective'], 'finalized_at': now(), 'model': model,
                    'model_review': metrics, 'priority': priority, 'findings': groups,
                    'observations': [item['observation'] for item in snapshot['progress']],
                    'limitations': 'Configurations are measured on the listed HTTP responses. Service discovery, exploitability and site-wide coverage were not assessed.',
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
