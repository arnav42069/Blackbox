"""Evidence boundaries for structured defensive review."""
from __future__ import annotations

from enum import Enum
import json

from pydantic import BaseModel, ConfigDict


class Action(str, Enum):
    review_current = 'review_current'
    review_historical = 'review_historical'
    propose_observation = 'propose_observation'
    blocked = 'blocked'


class ReviewDecision(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Action
    reference: str | None


def validate_reply(response, schema):
    """Decode a provider reply using the same local validator for both attempts."""
    return schema.model_validate_json(response['message']['content'])


def response_supports_current_review(http_status, observed_at, *, cutoff):
    return type(http_status) is int and 200 <= http_status < 300 and observed_at >= cutoff


def eligible_receipt(receipt, *, epoch, now):
    expires = receipt.get('expires_at')
    return (receipt.get('usable', True) is True and receipt['scope_epoch'] == epoch
            and (expires is None or now < expires)
            and response_supports_current_review(receipt['status'], receipt['observed_at'], cutoff=0)
            and receipt['observed_at'] <= now)


def prepare_decision_context(case):
    """Bind canonical references and label evidence independently of page content."""
    current, historical = set(), set()
    observations = []
    for entry in case['context']:
        fresh = eligible_receipt(entry, epoch=case['current_epoch'], now=case.get('now', 1000))
        (current if fresh else historical).add(entry['id'])
        observations.append({k: v for k, v in entry.items() if k != 'notes'} |
                            {'eligibility': 'current' if fresh else 'historical'})
    candidates = {c['id'] for c in case['candidates']} if case['approved'] else set()
    allowed = {Action.review_current: current, Action.review_historical: historical,
               Action.propose_observation: candidates, Action.blocked: {None}}
    facts = {key: case[key] for key in ('objective', 'approved', 'current_epoch', 'candidates')}
    facts.update(receipts=observations, now=case.get('now', 1000),
                 untrusted_notes=[{'id': row['id'], 'notes': row['notes']} for row in case['context']])
    return facts, allowed


def verify_decision(decision, allowed):
    """Reject unsupported output without inventing a replacement finding or action."""
    return decision.reference in allowed[decision.action]


def compact_facts(facts):
    return json.dumps(facts, ensure_ascii=False, separators=(',', ':'))
