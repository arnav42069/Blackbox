"""Pure planner state for read-only workspace objectives.

The caller owns authorization, dispatch, persistence and evidence provenance.
Transition functions mutate and return the caller's state. next_task returns
a detached copy. Persist state only from a trusted executor. After interrupting
an attempt, discard late results before starting another attempt of that task.
"""
from __future__ import annotations

import re
from copy import deepcopy
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator

from ..tools.workspace import LocalPath

MAX_TASKS = 12
MAX_ATTEMPTS = 2

TaskId = Annotated[str, Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$')]
Action = Literal['read', 'list']
WorkspacePath = Annotated[str, Field(min_length=1, max_length=512, description=(
    'A confined workspace-relative path. Use "." for the workspace root when listing.'
))]
Question = Annotated[str, Field(min_length=1, max_length=500, pattern=r'\S')]


def _dependency_order(edges):
    order = []
    visiting, visited = set(), set()

    def visit(task_id):
        if task_id in visiting:
            raise ValueError('Task dependencies contain a cycle')
        if task_id not in edges:
            raise ValueError(f'Unknown dependency: {task_id}')
        if task_id in visited:
            return
        visiting.add(task_id)
        for dependency in edges[task_id]:
            visit(dependency)
        visiting.remove(task_id)
        visited.add(task_id)
        order.append(task_id)

    for task_id in edges:
        visit(task_id)
    return order


class WorkspaceTask(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

    id: TaskId
    action: Action
    path: WorkspacePath
    depends_on: list[TaskId] = Field(default_factory=list, max_length=MAX_TASKS - 1)
    condition: Literal['on_success', 'on_failure'] = Field(
        default='on_success',
        description='Recovery requires a measured dependency failure and no unsettled attempts.',
    )
    expected: Literal['readable', 'listed', 'contains']
    value: str | None = Field(default=None, min_length=1, max_length=32768, description=(
        'Required literal, case-sensitive text for contains. Omit for readable or listed.'
    ))
    required: bool = True

    @field_validator('path')
    @classmethod
    def confined_path(cls, value):
        if not value.strip() or '\x7f' in value or re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:', value):
            raise ValueError('Expected a workspace-relative path')
        # Reuse the existing lexical workspace rules without resolving or opening anything.
        return LocalPath.relative_path(value)

    @model_validator(mode='after')
    def validate_task(self):
        if self.id in self.depends_on or len(self.depends_on) != len(set(self.depends_on)):
            raise ValueError('Dependencies must be distinct and cannot name the task itself')
        if self.condition == 'on_failure' and not self.depends_on:
            raise ValueError('Recovery requires at least one dependency')
        if (self.expected == 'listed') != (self.action == 'list'):
            raise ValueError('Use listed for a list action, or readable/contains for a read')
        if self.action == 'read' and self.path == '.':
            raise ValueError('A read must name a file')
        if (self.expected == 'contains') != (self.value is not None):
            raise ValueError('Only contains requires a literal value')
        return self


class PlanProposal(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

    intent: str = Field(min_length=1, max_length=1000, pattern=r'\S')
    questions: list[Question] = Field(default_factory=list, max_length=MAX_TASKS)
    tasks: list[WorkspaceTask] = Field(max_length=MAX_TASKS, description=(
        'Between one and twelve tasks, with at least one required task. '
        'Use an empty array only when asking for clarification.'
    ))

    @model_validator(mode='after')
    def validate_graph(self):
        if not self.tasks:
            if not self.questions:
                raise ValueError('An empty task list requires a clarification question')
            return self
        if not any(task.required for task in self.tasks):
            raise ValueError('An executable plan must have a required task')
        edges = {task.id: task.depends_on for task in self.tasks}
        if len(edges) != len(self.tasks):
            raise ValueError('Task IDs must be distinct')
        if len({(task.action, task.path) for task in self.tasks}) != len(self.tasks):
            raise ValueError('Each action and workspace path may appear only once')
        _dependency_order(edges)
        return self


class WorkspaceObservation(BaseModel):
    """An executor result. Text is the measured public output, including an empty file."""
    model_config = ConfigDict(extra='forbid', strict=True)

    evidence_id: str = Field(min_length=1, max_length=256, pattern=r'^\S+$')
    action: Action
    path: WorkspacePath
    ok: bool
    truncated: bool
    text: str
    error: str | dict[str, JsonValue] | None

    @model_validator(mode='after')
    def consistent_result(self):
        if self.ok and self.error is not None:
            raise ValueError('Successful evidence cannot carry an execution error')
        return self


def _proposal(proposal):
    # Revalidate even model instances, whose nested fields are mutable.
    if isinstance(proposal, PlanProposal):
        proposal = proposal.model_dump(mode='json')
    return PlanProposal.model_validate(proposal)


def _new_task(task):
    return {**task, 'status': 'proposed', 'attempts': 0, 'evidence_id': None, 'reason': None}


def _task_definition(task):
    return {field: task[field] for field in WorkspaceTask.model_fields}


def _refresh(state):
    # Only an unneeded recovery branch is waived. A blocked success branch
    # or a failed required predicate still prevents objective completion.
    tasks = {task['id']: task for task in state['tasks']}
    settled = {'complete', 'failed', 'blocked', 'interrupted'}
    for task_id in _dependency_order({key: task['depends_on'] for key, task in tasks.items()}):
        task = tasks[task_id]
        if task['status'] not in {'proposed', 'ready', 'blocked'}:
            continue
        dependencies = [tasks[key]['status'] for key in task['depends_on']]
        if any(status not in settled for status in dependencies):
            task.update(status='proposed', reason=None)
        elif task['condition'] == 'on_failure':
            if 'failed' in dependencies and 'interrupted' not in dependencies:
                task.update(status='ready', reason=None)
            else:
                reason = 'inactive' if all(status == 'complete' for status in dependencies) else 'dependency'
                task.update(status='blocked', reason=reason)
        elif all(status == 'complete' for status in dependencies):
            task.update(status='ready', reason=None)
        else:
            task.update(status='blocked', reason='dependency')

    required = [task for task in tasks.values() if task['required']]
    if any(task['status'] == 'running' for task in tasks.values()):
        state['status'] = 'running'
    elif state['awaiting_clarification']:
        state['status'] = 'blocked'
    elif required and all(task['status'] == 'complete' or task['reason'] == 'inactive' for task in required):
        state['status'] = 'completed'
    elif state['remaining_budget'] and any(task['status'] == 'ready' for task in tasks.values()):
        state['status'] = 'ready'
    elif any(task['status'] == 'complete' for task in tasks.values()):
        state['status'] = 'partial'
    elif any(task['status'] == 'failed' for task in required):
        state['status'] = 'failed'
    else:
        state['status'] = 'blocked'
    return state


def create_state(original: str, proposal: PlanProposal | dict, budget: int) -> dict:
    """Start with an executor-supplied budget. Zero is valid and cannot dispatch work."""
    if not isinstance(original, str) or not original.strip():
        raise ValueError('An original objective is required')
    if type(budget) is not int or budget < 0:
        raise ValueError('Budget must be a nonnegative integer')
    plan = _proposal(proposal)
    data = plan.model_dump(mode='json')
    return _refresh({
        'original': original, 'intent': plan.intent, 'questions': data['questions'],
        'tasks': [_new_task(task) for task in data['tasks']],
        'remaining_budget': budget, 'awaiting_clarification': not plan.tasks,
        'observations': [], 'history': [],
    })


def next_task(state: dict) -> dict | None:
    """Recommend the first runnable task in proposal order, without consuming budget."""
    if state['status'] != 'ready':
        return None
    return next((deepcopy(task) for task in state['tasks'] if task['status'] == 'ready'), None)


def _find_task(state, task_id):
    for task in state['tasks']:
        if task['id'] == task_id:
            return task
    raise ValueError(f'Unknown task: {task_id}')


def start_task(state: dict, task_id: str) -> dict:
    """Charge one attempt before dispatch. Only one task may be in flight."""
    task = _find_task(state, task_id)
    if (state['status'] != 'ready' or task['status'] != 'ready'
            or state['remaining_budget'] <= 0 or task['attempts'] >= MAX_ATTEMPTS):
        raise ValueError(f'Task is not runnable: {task_id}')
    state['remaining_budget'] -= 1
    task.update(status='running', attempts=task['attempts'] + 1)
    state['history'].append({'event': 'started', 'task_id': task_id})
    return _refresh(state)


def record_observation(state: dict, task_id: str, observation: dict) -> dict:
    """Bind fresh executor evidence to the running task and evaluate its predicate."""
    task = _find_task(state, task_id)
    if state['status'] != 'running' or task['status'] != 'running':
        raise ValueError(f'Task is not running: {task_id}')
    observed = WorkspaceObservation.model_validate(observation)
    if (observed.action, observed.path) != (task['action'], task['path']):
        raise ValueError('Evidence action and path must match the running task exactly')
    if any(o['evidence_id'] == observed.evidence_id for o in state['observations']):
        raise ValueError('Evidence ID has already been recorded')

    reason = None
    if not observed.ok:
        reason = 'execution_failed'
    elif observed.truncated:
        reason = 'truncated'
    elif task['expected'] == 'contains' and task['value'] not in observed.text:
        reason = 'literal_absent'
    task.update(status='failed' if reason else 'complete', reason=reason, evidence_id=observed.evidence_id)
    state['observations'].append({'task_id': task_id, **observed.model_dump(mode='json')})
    state['history'].append({'event': 'observed', 'task_id': task_id, 'evidence_id': observed.evidence_id})
    return _refresh(state)


def interrupt(state: dict) -> dict:
    """Keep settled evidence and paid attempts. Resume with merge_replan."""
    if state['status'] in {'completed', 'interrupted'}:
        return state
    for task in state['tasks']:
        if task['status'] == 'running':
            task.update(status='interrupted', reason='uncertain_execution')
    state['status'] = 'interrupted'
    state['history'].append({'event': 'interrupted'})
    return state


def merge_replan(state: dict, proposal: PlanProposal | dict) -> dict:
    """Merge a self-contained proposal without dropping or redefining existing tasks.

    Repeating an unchanged failed/interrupted task requests a retry, capped at
    two total starts. A successful task is reused. Include unchanged existing
    definitions when a new task depends on them. Questions-only proposals
    pause the graph until an executable proposal arrives.
    """
    if state['status'] == 'running':
        raise ValueError('Settle or interrupt the in-flight task before replanning')
    plan = _proposal(proposal)
    incoming = plan.model_dump(mode='json')
    existing = {task['id']: task for task in state['tasks']}
    additions = []
    retries = []
    for task in incoming['tasks']:
        previous = existing.get(task['id'])
        if previous is None:
            additions.append(task)
        elif _task_definition(previous) != task:
            raise ValueError(f'Cannot redefine task {task["id"]}')
        elif previous['status'] in {'failed', 'interrupted'} and previous['attempts'] < MAX_ATTEMPTS:
            retries.append(previous)
    # Validate cross-proposal duplicates and the total graph before any mutation.
    PlanProposal.model_validate({
        **incoming, 'tasks': [*map(_task_definition, state['tasks']), *additions],
    })

    state['intent'] = plan.intent
    state['questions'] = incoming['questions']
    state['awaiting_clarification'] = not plan.tasks
    state['tasks'].extend(_new_task(task) for task in additions)
    for task in retries:
        task.update(status='proposed', reason=None, evidence_id=None)
    state['history'].append({
        'event': 'replanned', 'added': [task['id'] for task in additions],
        'retried': [task['id'] for task in retries],
    })
    return _refresh(state)
