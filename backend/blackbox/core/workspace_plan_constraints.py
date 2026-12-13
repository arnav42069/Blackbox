"""Preserve explicit user constraints when validating local model proposals."""
from __future__ import annotations

import re

from .workspace_objective_graph import PlanProposal


_LITERAL = re.compile(
    r"\b(?:contains?|literal|(?:exact|case-sensitive)\s+(?:text|string|marker|phrase))\s+"
    r"(?P<quote>[\"'`])(?P<text>[^\n]+?)(?P=quote)", re.I,
)
_GUARD = re.compile(
    r'\b(?:if|only\s+after)\b[^,;\n!?]{0,120}?'
    r'\b(?:(?P<success>succeed(?:s|ed)?|exists?)|(?P<failure>fail(?:s|ed)?|(?:is|was)\s+(?:missing|unavailable)))\b', re.I,
)
_OUTSIDE_PATH = re.compile(r'(?<![\w./:])(?:\.\./|~/|/)(?!/)[^\s\"\'`<>]+|(?<![\w./])(?:[^\s\"\'`<>/]+/)\.\./[^\s\"\'`<>]+')
_BEST_EFFORT = re.compile(r'\b(?:best effort|optional|if available)\b', re.I)


class PlanConstraintError(ValueError):
    """An explicit constraint could not be matched to the proposed local steps."""


def _literals_and_mask(instruction):
    literals = list(_LITERAL.finditer(instruction))
    masked = list(instruction)
    for match in literals:
        start, end = match.span('text')
        masked[start:end] = ' ' * (end - start)
    return literals, ''.join(masked)


def outside_workspace(instruction):
    """Quoted search data may contain slash-prefixed text without naming a path."""
    _, masked = _literals_and_mask(instruction)
    return bool(_OUTSIDE_PATH.search(masked) or re.search(r'(?<![\w./:])/(?=\s|$)', masked))


def _mentions(text, task):
    path = task['path']
    if path == '.' and task['action'] == 'list':
        pattern = r'(?<![\w.])\.(?=\s|[),;]|$)|\b(?:workspace root|top.level)\b'
    else:
        pattern = r'(?<![\w./-])' + re.escape(path) + r'(?![\w/-]|\.[\w.])'
    # Whitespace and punctuation inside a quoted filename are not path boundaries.
    quoted = [match.span(2) for match in re.finditer(
        r"""(?<!\w)(["'`])([^\n]+?)\1(?!\w)""", text)]
    return [match for match in re.finditer(pattern, text)
            if all(match.end() <= start or match.start() >= end or match.span() == (start, end)
                   for start, end in quoted)]


def _verified_pair(text, tasks, guard):
    if len(tasks) != 2:
        raise PlanConstraintError('Clarify which two workspace actions the condition connects.')
    references = [(step, _mentions(text, step)) for step in tasks]
    if any(not mentions for _, mentions in references):
        raise PlanConstraintError('The condition must name two workspace paths in this plan.')
    inside = [(step, spans) for step, spans in references
              if any(guard.start() <= span.start() < guard.end() for span in spans)]
    if len(inside) == 1:
        prerequisite = inside[0][0]
        return prerequisite, next(step for step, _ in references if step is not prerequisite)
    if inside or guard.start() <= min(spans[0].start() for _, spans in references):
        raise PlanConstraintError('Clarify which workspace action must happen first.')
    listings = [step for step in tasks if step['action'] == 'list']
    if len(listings) == 1 and re.search(r'\b(?:directory|workspace) listing\b', guard[0], re.I):
        prerequisite, = listings
        return prerequisite, next(step for step in tasks if step is not prerequisite)
    ranked = sorted(references, key=lambda item: item[1][0].start())
    if guard.start() > ranked[1][1][0].end() and not re.search(r'\bfirst\b', guard[0], re.I):
        raise PlanConstraintError('Name the action whose result controls the conditional step.')
    return ranked[0][0], ranked[1][0]


def preserve_constraints(instruction, proposal):
    """Tighten existing, named steps. This never adds an action or a path."""
    if not proposal.tasks:
        return proposal
    literals, masked = _literals_and_mask(instruction)
    plan = proposal.model_dump(mode='json')
    tasks = plan['tasks']
    reads = [step for step in tasks if step['action'] == 'read']
    bound = set()
    for literal in literals:
        # Bind each literal to the last explicit file reference before it.
        candidates = [(span.end(), step) for step in reads for span in _mentions(masked, step)
                      if span.end() <= literal.start()]
        if not candidates:
            raise PlanConstraintError('Name the workspace file for the literal content check.')
        step = max(candidates, key=lambda item: item[0])[1]
        if step['id'] in bound:
            raise PlanConstraintError('Submit each literal assertion against the same file separately.')
        bound.add(step['id'])
        step.update(expected='contains', value=literal['text'], required=True)

    guards = list(_GUARD.finditer(masked))
    if not guards and re.search(r'\b(?:unless|only\s+(?:if|when|after))\b', masked, re.I):
        raise PlanConstraintError('Name an action and whether its success or failure triggers the next step.')
    if len(guards) > 1:
        raise PlanConstraintError('Clarify the order of the conditional workspace actions.')
    if guards:
        guard, = guards
        prerequisite, dependent = _verified_pair(masked, tasks, guard)
        is_failure = guard['failure'] is not None
        # Preserve any additional prerequisite only if compatible with the approved graph.
        if dependent['id'] in prerequisite['depends_on']:
            raise PlanConstraintError('The proposed dependency reverses the requested order.')
        if prerequisite['id'] not in dependent['depends_on']:
            dependent['depends_on'].append(prerequisite['id'])
        dependent.update(condition='on_failure' if is_failure else 'on_success', required=True)
        if not is_failure:
            prerequisite['required'] = True
        elif (_BEST_EFFORT.search(masked[:guard.start()])
              or re.search(r'\bfirst\s+(?:read|list|action)\b.{0,20}\bbest effort\b', masked, re.I)):
            prerequisite['required'] = False

    return PlanProposal.model_validate(plan)


def preserve_replan_scope(instruction, previous_tasks, proposal):
    """New replan steps need an explicit workspace path in the original request."""
    _, masked = _literals_and_mask(instruction)
    known = {(task['action'], task['path']) for task in previous_tasks}
    for task in proposal.model_dump(mode='json')['tasks']:
        if (task['action'], task['path']) not in known and not _named_path(masked, task):
            raise PlanConstraintError('A replan must keep existing steps or use exact paths named in the original objective. Retry a failed step using its original ID.')
    return proposal


def _named_path(text, task):
    path = task['path']
    if path == '.':
        # Sentence-ending punctuation alone cannot authorize a root listing.
        return task['action'] == 'list' and bool(re.search(
            r"""\b(?:workspace root|top[- ]level|list (?:the )?workspace)\b|\blist\s+[`"']?\.(?![\w/])""",
            text, re.I))
    for span in _mentions(text, task):
        if '.' in path or '/' in path:
            return True
        # A noun in descriptive prose is not necessarily a filename.
        before, after = text[:span.start()], text[span.end():]
        if before.endswith(('"', "'", '`')) and after.startswith(before[-1]):
            return True
        # Allow a second explicitly coordinated name, e.g. Read README and LICENSE.
        if (re.search(r'\b(?:read|open|list|inspect|file|directory|folder|path|named)\s+'
                      r'(?:[\w./-]+\s+and\s+)?$', before, re.I)
                and re.match(r'\s*(?:[.,;!?]|$|(?:and|then|if|only|contains?)\b)', after, re.I)):
            return True
    return False


def require_named_paths(instruction, proposal):
    """Discard the entire initial plan if a proposed path lacks a user reference."""
    _, masked = _literals_and_mask(instruction)
    if any(not _named_path(masked, task) for task in proposal.model_dump(mode='json')['tasks']):
        return PlanProposal(intent='Clarify workspace paths', tasks=[], questions=[
            'Which exact workspace paths should I use? Quote names without extensions if needed.',
        ])
    return proposal
