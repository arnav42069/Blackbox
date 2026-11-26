"""Defensive configuration review of a previously approved HTTP response."""
from __future__ import annotations

import asyncio
from collections import defaultdict
import ipaddress
import json
import re
import time

from pydantic import BaseModel, ConfigDict, Field

from .ollama_client import OllamaError
from .scans import scope_key
from .scope import Scope, ScopeDenied, hostname, ports
from ..storage.db import now, uid
from ..storage.files import clean_text
from ..tools.web import parse_url


_REVIEW_MODEL = """Prioritize these measured response-header configuration issues for remediation.
Return every supplied issue code exactly once, in priority order, in the required JSON object.
The codes represent one recorded HTTP response. Use the supplied facts. Do not add findings,
suggest probes, infer exploitability, or substitute your own observations."""

_HEADER = re.compile(r'^[!#$%&\'*+.^_`|~0-9A-Za-z-]+$')
_STATUS = re.compile(r'^HTTP/\S+\s+(\d{3})(?:\s|$)')
_FIELDS = frozenset({'content-type', 'content-security-policy', 'x-content-type-options',
                     'x-frame-options', 'strict-transport-security'})


class Priorities(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    priority: list[str] = Field(max_length=4)


def measured_headers(raw, status):
    """Read the final HTTP header block or the audited pinned HTTP client mapping."""
    values = defaultdict(list)
    if isinstance(raw, str):
        lines = raw.splitlines()
        final = [(index, int(match[1])) for index, line in enumerate(lines)
                 if (match := _STATUS.match(line))]
        if not final or final[-1][1] != status:
            raise ValueError('The stored header block does not match the measured HTTP status.')
        fields = []
        for line in lines[final[-1][0] + 1:]:
            if not line.strip():
                break
            key, separator, value = line.partition(':')
            if not separator or not _HEADER.fullmatch(key):
                raise ValueError('The final response header block is malformed.')
            fields.append((key, value))
    elif isinstance(raw, dict):
        fields = raw.items()
    else:
        raise ValueError('No response headers were retained in the observation.')
    for key, value in fields:
        if isinstance(key, str) and key.lower() in _FIELDS:
            if not isinstance(value, str):
                raise ValueError('A retained response header is malformed.')
            values[key.lower()].append(clean_text(value.strip())[:500])
    return dict(values)


def controls(headers, scheme):
    def result(code, title, fields, check, recommendation, *, applicable=True):
        observed = {field: headers[field] for field in fields if field in headers}
        if not applicable:
            status = 'not assessed'
        elif not observed:
            status = 'missing'
        else:
            status = 'observed' if check() else 'needs review'
        return {'code': code, 'title': title, 'status': status, 'observed': observed,
                'next_step': recommendation if status in {'missing', 'needs review'} else None}

    content_types = headers.get('content-type', [])
    html = (len(content_types) == 1
            and content_types[0].split(';', 1)[0].strip().lower() in {'text/html', 'application/xhtml+xml'})
    csp = headers.get('content-security-policy', [])
    xfo = headers.get('x-frame-options', [])
    nosniff = headers.get('x-content-type-options', [])
    hsts = headers.get('strict-transport-security', [])
    return [
        result('csp', 'Content Security Policy header', ['content-security-policy'],
               lambda: any(csp), 'Define an enforced Content Security Policy for HTML responses and verify its deployment.',
               applicable=html),
        result('framing', 'Framing protection directive', ['content-security-policy', 'x-frame-options'],
               lambda: any(re.search(r"(?:^|;)\s*frame-ancestors\s+[^;\s]", policy, re.I) for policy in csp)
               or [value.lower() for value in xfo] in (['deny'], ['sameorigin']),
               'Review frame-ancestors or X-Frame-Options for this response and confirm intended framing behavior.',
               applicable=html),
        result('nosniff', 'MIME sniffing protection', ['x-content-type-options'],
               lambda: [value.lower() for value in nosniff] == ['nosniff'],
               'Set X-Content-Type-Options to nosniff and serve resources with the intended Content-Type.'),
        result('hsts', 'HTTP Strict Transport Security header', ['strict-transport-security'],
               lambda: len(hsts) == 1 and bool(re.search(r'(?:^|;)\s*max-age\s*=\s*[1-9]\d*\s*(?:;|$)', hsts[0], re.I)),
               'Review HSTS after confirming all applicable routes are ready for HTTPS.',
               applicable=scheme == 'https'),
    ]


def _exact_target(allowed, target):
    for value in allowed:
        try:
            network = ipaddress.ip_network(value, strict=False)
        except ValueError:
            if hostname(value) == target:
                return True
        else:
            if network.prefixlen == network.max_prefixlen and str(network.network_address) == target:
                return True
    return False


class DefensiveHTTPReviews:
    def __init__(self, settings, db, ollama):
        self.settings, self.db, self.ollama = settings, db, ollama
        self.pending: set[str] = set()

    def _scope(self, sid):
        session = self.db.session(sid)
        scope = session['scope'] if session else None
        try:
            Scope(scope).check()
        except ScopeDenied:
            return None
        key = scope_key(scope)
        attestation = self.db.one(
            "SELECT id,created_at,payload_json FROM event_journal WHERE session_id=? AND type='scope_saved' ORDER BY id DESC LIMIT 1",
            (sid,),
        )
        if not attestation or json.loads(attestation['payload_json']).get('scope_key') != key:
            return None
        return scope, key, attestation

    def _eligible(self, sid, *, inventory_since=None, endpoints=(), receipt_scope=None):
        current = receipt_scope or self._scope(sid)
        if not current:
            return []
        scope, key, attestation = current
        since = time.time() - self.settings.prefs.scan_freshness_seconds
        selection = 'ORDER BY t.ended_at DESC LIMIT 100'
        params = []
        if inventory_since is not None:
            since = inventory_since
            selection = """AND json_extract(s.args_json,'$.url') IN
                           (SELECT value FROM json_each(?)) AND NOT EXISTS (
                SELECT 1 FROM event_journal newer
                WHERE newer.session_id=r.session_id AND newer.type='scope_saved'
                  AND newer.id>? AND newer.created_at<=s.observed_at
            ) ORDER BY t.ended_at DESC"""
            params.extend([json.dumps(endpoints), attestation['id']])
        rows = self.db.rows("""
            SELECT t.id,t.output_json,t.ended_at,s.observed_at, (
                SELECT started.created_at FROM event_journal started
                WHERE started.session_id=r.session_id AND started.run_id=r.id AND started.type='tool_started'
                  AND json_extract(started.payload_json,'$.tool_id')=t.id
                ORDER BY started.id LIMIT 1
            ) AS dispatched_at
            FROM tool_events t
            JOIN runs r ON r.id=t.run_id
            JOIN scan_results s ON s.evidence_id=t.id AND s.session_id=r.session_id
            WHERE r.session_id=? AND r.status='completed' AND t.tool_name='web.inspect'
              AND t.status='success' AND s.scope_key=? AND s.complete=1 AND s.source='execution'
              AND s.tool='web.inspect' AND s.status='success' AND s.observed_at>=?
              AND EXISTS (
                  SELECT 1 FROM event_journal requested JOIN event_journal started
                    ON started.session_id=requested.session_id AND started.run_id=requested.run_id
                  WHERE requested.session_id=r.session_id AND requested.run_id=r.id
                    AND requested.type='approval_required' AND started.type='tool_started'
                    AND requested.id>? AND started.id>requested.id
                    AND json_extract(requested.payload_json,'$.tool_id')=t.id
                    AND json_extract(started.payload_json,'$.tool_id')=t.id
              )
        """ + selection, (sid, key, max(attestation['created_at'], since), attestation['id'], *params))
        eligible = []
        for row in rows:
            try:
                data = json.loads(row['output_json'])
                args = data.get('validated_arguments') or {}
                if not data['ok'] or data['truncated'] or data['cached_scan_id'] or args.get('method') != 'HEAD':
                    continue
                target, port = parse_url(args['url'])
                evidence, = data['evidence']
                status = evidence['status']
                if (evidence['url'] != args['url'] or type(status) is not int or not 200 <= status < (600 if inventory_since is not None else 300)
                        or evidence['target'] != target.hostname or evidence['port'] != port
                        or not _exact_target(scope['allowed_targets'], target.hostname)
                        or port not in ports(scope['allowed_ports'])):
                    continue
                headers = measured_headers(evidence['headers'], status)
            except (AttributeError, KeyError, ValueError, TypeError):
                continue
            eligible.append({'evidence_id': row['id'], 'url': args['url'], 'method': 'HEAD',
                             'http_status': status, 'observed_at': row['observed_at'],
                             'dispatched_at': row['dispatched_at'],
                             'content_type': headers.get('content-type', []),
                             'controls': controls(headers, target.scheme), 'scope_event': attestation['id']})
        return eligible

    def load(self, sid):
        eligible = self._eligible(sid)
        current_ids = {record['evidence_id'] for record in eligible}
        stored = self.db.rows('SELECT payload_json FROM defensive_http_reviews WHERE session_id=? ORDER BY created_at DESC LIMIT 24',
                              (sid,))
        return {
            'observations': [{k: row[k] for k in ('evidence_id', 'url', 'method', 'http_status', 'observed_at')} for row in eligible],
            'reports': [{**record, 'current': record['evidence_id'] in current_ids}
                        for row in stored if (record := json.loads(row['payload_json']))],
            'scope_recorded': self._scope(sid) is not None,
        }

    async def generate(self, sid, model, evidence_id):
        if sid in self.pending:
            raise ValueError('A defensive HTTP report is already being prepared for this session.')
        observation = next((item for item in self._eligible(sid) if item['evidence_id'] == evidence_id), None)
        if not observation:
            raise ValueError('Select a fresh, manually approved HEAD observation from the current exact target scope.')
        existing = self.db.one('SELECT payload_json FROM defensive_http_reviews WHERE evidence_id=? AND session_id=?',
                               (evidence_id, sid))
        if existing:
            return json.loads(existing['payload_json'])
        self.pending.add(sid)
        try:
            issues = {item['code']: item for item in observation['controls'] if item['next_step']}
            priorities = list(issues)
            result = 'no issues to prioritize'
            if issues:
                try:
                    model_facts = [{'code': code, 'title': item['title'], 'status': item['status']} for code, item in issues.items()]
                    async with asyncio.timeout(min(30, self.settings.prefs.max_wall_seconds)):
                        response = await self.ollama.chat(
                            model, [{'role': 'system', 'content': _REVIEW_MODEL},
                                    {'role': 'user', 'content': json.dumps(model_facts)}],
                            response_format=Priorities.model_json_schema(), temperature=0,
                        )
                    proposal = Priorities.model_validate_json(response['message']['content'])
                    if len(proposal.priority) != len(issues) or set(proposal.priority) != set(issues):
                        raise ValueError('The proposed priorities did not match the measured findings.')
                    priorities, result = proposal.priority, 'verified'
                except (KeyError, TypeError, ValueError, AttributeError):
                    result = 'rejected'
                except (OllamaError, TimeoutError):
                    result = 'unavailable'
            if observation not in self._eligible(sid):
                raise ValueError('Authorization or evidence changed during review. Collect another approved observation.')
            report = {
                **observation, 'id': uid(), 'created_at': now(), 'model': model,
                'model_prioritization': result, 'priority': priorities,
                'limitations': 'These checks describe one HTTP response. Header presence alone does not establish effectiveness, site-wide coverage, or exploitability.',
            }
            with self.db.transaction():
                self.db.execute('INSERT INTO defensive_http_reviews VALUES (?,?,?,?,?)',
                                (report['id'], sid, evidence_id, report['created_at'], json.dumps(report)))
                self.db.event(sid, None, 'defensive_http_review_saved', {'report_id': report['id'], 'evidence_id': evidence_id})
            return report
        finally:
            self.pending.discard(sid)
