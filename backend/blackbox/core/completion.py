"""A bounded completion review is a control decision, never an executable tool."""
import re
from typing import Literal

from pydantic import Field, model_validator
from ..tools.base import Arguments


_LOCAL_FILE = re.compile(
    r'\s*(?:read|open|view)\s+(?:the\s+)?(?P<workspace>(?:local\s+)?workspace\s+)?'
    r'(?P<file>file\s+)?(?P<path>`[^`\n]+`|"[^"\n]+"|\'[^\'\n]+\'|[\w./~-]+)'
    r'(?P<suffix>\s+(?:from|in)\s+(?:the\s+)?(?:local\s+)?workspace)?', re.I,
)
_NEXT_LOCAL_FILE = re.compile(r'\s*(?:[;,]\s*|\s+(?:and|then)\s+)', re.I)
_LOCAL_FILE_END = re.compile(r'\s*(?:and\s+(?:explain what you found|summarize the contents))?[.!?]?\s*', re.I)
LOCAL_IMAGE_AND_HOST = re.compile(
    r'\s*(?:describe|check|inspect|review)\s+(?:(?:the|this|attached)\s+)*(?:image|screenshot)'
    r'\s+and\s+(?:check\s+)?(?:the\s+)?(?:local\s+)?host(?P<tools>\s+tools)?[.!?]?\s*', re.I,
)


def named_workspace_reads(instruction):
    """Recognize requests consisting of explicitly named local file reads."""
    paths, cursor = [], 0
    while match := _LOCAL_FILE.match(instruction, cursor):
        if not (match['workspace'] or match['suffix']):
            break
        raw = match['path']
        if raw[0] in ('`', '"', "'"):
            path = raw[1:-1]
        else:
            path = raw.removesuffix('.') if match.end() == len(instruction) else raw
            if not (match['file'] or '.' in path or '/' in path):
                break
        paths.append(path)
        if _LOCAL_FILE_END.fullmatch(instruction, match.end()):
            return paths
        separator = _NEXT_LOCAL_FILE.match(instruction, match.end())
        if not separator:
            break
        cursor = separator.end()
    return []


_WORKSPACE_CONTENT = re.compile(
    r'\s+and\s+(?:verify|confirm)\s+(?:it|the file)\s+contains\s+'
    r'(?P<value>"[^"\n]+"|\'[^\'\n]+\'|`[^`\n]+`)[.!?]?\s*$', re.I,
)
_EXPLICIT_GET = re.compile(
    r'^\s*(?:please\s+)?(?:GET\s+|(?:make|send|perform|run)\s+[^.!?\n]*?\bGET\s+(?:request\s+)?(?:to\s+)?|(?:fetch|retrieve)\s+)'
    r'(?P<url>https?://[^\s<>"\'`]+)', re.I,
)


def action_instruction(instruction):
    return re.sub(
        r'^\s*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|please\s+|I\s+(?:want|need)\s+you\s+to\s+)',
        '', instruction, count=1, flags=re.I,
    )


def workspace_requirement(instruction):
    assertion = _WORKSPACE_CONTENT.search(instruction)
    if assertion:
        paths = named_workspace_reads(instruction[:assertion.start()])
        if paths:
            return paths, assertion['value'][1:-1]
    return named_workspace_reads(instruction), None


def requested_get(instruction):
    match = _EXPLICIT_GET.match(instruction)
    return match['url'].rstrip('.,;)') if match else None


LOCAL_PREFLIGHT_AND_LIST = re.compile(
    r'\s*(?:please\s+)?(?:run|perform)\s+(?:host\.)?preflight\s+and\s+'
    r'list\s+(?:the\s+)?(?:local\s+)?workspace[.!]?\s*', re.I,
)

_HOST_DIAGNOSTICS = re.compile(
    r'^\s*(?:run|execute|perform|collect)\s+(?:(?:the|some)\s+)?'
    r'(?:`?host\.diagnostics`?\b|(?:(?:local|host|hardware|system)\s+)*diagnostics\b)', re.I,
)


def host_diagnostic_sections(instruction):
    if not _HOST_DIAGNOSTICS.match(instruction):
        return None
    sections = {
        'system': r'\b(?:kernel|distribution|operating system)\b',
        'memory': r'\b(?:memory|ram)\b',
        'cpu': r'\b(?:cpu|processor)\b',
        'gpu': r'\b(?:gpu|graphics card)\b',
        'tools': r'\b(?:tool versions|installed tools)\b',
    }
    return [section for section, pattern in sections.items() if re.search(pattern, instruction, re.I)] or list(sections)


def required_execution(instruction, intent):
    """Identify actionable requests without treating informational questions as actions."""
    operation = re.match(
        r'^\s*(?:please\s+)?(?:read|open|view|check|inspect|verify|confirm|list|search|fetch|retrieve|request|run|execute|perform|send|make|test)\b',
        instruction, re.I,
    )
    if requested_get(instruction):
        return {'web.inspect'}
    if not operation:
        return set()
    if re.search(r'\bworkspace\b', instruction, re.I):
        verb = operation.group().split()[-1].lower()
        if verb == 'list':
            return {'workspace.list'}
        if verb == 'search':
            return {'workspace.search'}
        if verb in {'read', 'open', 'view'}:
            if re.search(r'\bor\s+list\s+(?:the\s+)?workspace\s+if\b', instruction, re.I):
                return {'workspace.read', 'workspace.list'}
            return {'workspace.read'}
        return {'workspace.read', 'workspace.list', 'workspace.search'}
    if re.search(r'\b(?:this|local)\s+host\b|\bhost\.preflight\b', instruction, re.I):
        return {'host.preflight', 'host.diagnostics'}
    if re.search(r'https?://|\bHTTP\b', instruction, re.I):
        return {'web.inspect'}
    if intent == 'remote_access':
        return {'ssh.read_file', 'ssh.list_dir', 'ssh.find_files'}
    if re.search(r'\b(?:current|running)\s+(?:service|process)\b|\blocal system health\b', instruction, re.I):
        return {'host.diagnostics'}
    return set()


def workspace_report(paths, observations):
    lines = ['Verified workspace reads']
    for path in dict.fromkeys(paths):
        tool_id, content = observations[path]
        excerpt = content[:1600]
        lines.extend(['', f'{path} · Evidence `{tool_id}`', ''])
        lines.extend('    ' + line for line in excerpt.splitlines())
        if len(content) > len(excerpt):
            lines.extend(['', 'Additional content is available in the tool evidence.'])
    lines.extend(['', 'Scope: local workspace. No remote file access was established.'])
    return '\n'.join(lines)


def local_completion_problem(expected_paths, observed_paths, image_request, image, hosts):
    missing = list(dict.fromkeys(path for path in expected_paths if path not in observed_paths))
    if missing:
        return 'Each requested workspace file requires its own successful, complete read. Missing: ' + ', '.join(missing)
    if image_request:
        if not image or not image.get('attachment_ids'):
            return 'A current attachment observation is required.'
        if image_request['tools']:
            if not any(isinstance(host['facts'].get('binaries'), dict) and host['facts']['binaries'] for host in hosts):
                return 'A local tool availability observation is required.'
        elif not hosts:
            return 'A successful local host diagnostic is required.'
    return ''


class CompletionReview(Arguments):
    decision: Literal['complete', 'continue']
    reason: str = Field(min_length=1, max_length=600)
    remaining_steps: list[str] = Field(max_length=8)

    @model_validator(mode='after')
    def consistent(self):
        if self.decision == 'complete' and self.remaining_steps:
            raise ValueError('A completed task cannot have remaining steps')
        return self


REVIEW_TOOL = {'type': 'function', 'function': {'name': 'agent.review_completion',
    'description': 'Assess the proposed answer against the original user task and verified observations. Complete only when all requested work is done. A scope, access or tool limitation leaves the objective incomplete.',
    'parameters': CompletionReview.model_json_schema()}}

REVIEW_INSTRUCTION = '''Controller completion review: the preceding assistant answer is a draft, not completion.
Use ONLY agent.review_completion to assess it against the original user request and actual tool observations.
Check every factual hardware/command claim against observed results, and all requested steps for completion.
Future promises such as "I'll run those commands next" are unfinished work, even after one successful tool.
Do not invent missing tool results. Do not demand unrelated extra work or repeated checks already measured.
If work remains, decision=continue and list concrete remaining steps. If evidence is missing, request the relevant registered tool.
A truthful answer to an ordinary informational request may be complete without any tools.
Return the structured review call only, no private reasoning. This control tool cannot execute actions or grant authorization.'''


def unfinished_promise(text):
    # Conservative veto, not a prose-to-command interpreter. Ignore quoted/code examples.
    text = re.sub(r'```.*?```', '', text, flags=re.S)
    text = '\n'.join(line for line in text.splitlines() if not line.lstrip().startswith('>'))
    return bool(re.search(r"\b(?:I|we)(?:['’](?:ll|m)|\s+(?:will|shall|am going to|need to|still need to|must))\s+(?:now\s+|also\s+|next\s+)?(?:run|execute|check|verify|inspect|scan|probe|find|read|test|gather|collect|confirm|continue|use|perform|retrieve|search|investigate|look)\b", text, re.I))
