import json
from copy import deepcopy

import pytest
from pydantic import ValidationError

from blackbox.core.workspace_objective_graph import (
    PlanProposal,
    create_state,
    interrupt,
    merge_replan,
    next_task,
    record_observation,
    start_task,
)


def task(task_id='notes', path='notes.txt', action='read', **fields):
    expected = 'readable' if action == 'read' else 'listed'
    return {'id': task_id, 'path': path, 'action': action, 'expected': expected, **fields}


def plan(*tasks, **fields):
    return {'intent': 'Review workspace notes', 'tasks': list(tasks), **fields}


def evidence(evidence_id='receipt-1', action='read', path='notes.txt', **fields):
    return {'evidence_id': evidence_id, 'action': action, 'path': path,
            'ok': True, 'truncated': False, 'text': '', 'error': None, **fields}


@pytest.mark.parametrize('proposal', [
    plan(),
    plan(task(required=False)),
    plan(task(), task(path='other.txt')),
    plan(task(), task('alias', './notes.txt')),
    plan(task(depends_on=['absent'])),
    plan(task(depends_on=['notes'])),
    plan(task(depends_on=['other', 'other']), task('other', 'other.txt')),
    plan(task(depends_on=['other']), task('other', 'other.txt', depends_on=['notes'])),
    plan(task(condition='on_failure')),
    plan(task('invalid id')),
    plan(task(expected='contains')),
    plan(task(expected='contains', value='')),
    plan(task(value='extra')),
    plan(task(expected='listed')),
    plan(task(action='list', expected='contains', value='extra')),
    plan(task(action='write')),
    plan(task(required='true')),
    plan(task(status='complete')),
    plan(task(evidence_id='forged')),
    plan(task(), remaining_budget=10),
    plan(task(), scope='anywhere'),
    plan(task(), status='completed'),
    plan(task(), questions=[' ']),
    plan(*(task(str(i), f'{i}.txt') for i in range(13))),
])
def test_plan_rejects_invalid_graph_or_model_claims(proposal):
    with pytest.raises(ValidationError):
        PlanProposal.model_validate(proposal)


@pytest.mark.parametrize('path', [
    '', ' ', '.', '/etc/file', '../other', 'folder/../notes.txt', '~arnav/file',
    'C:/file', 'folder\\notes.txt', 'file:/tmp/notes', 'https://example.test/file',
    'folder/.ssh/data', 'folder/test.pem', 'notes\x00.txt', 'notes\x7f.txt',
])
def test_plan_rejects_malformed_or_unconfined_read_path(path):
    with pytest.raises(ValidationError):
        PlanProposal.model_validate(plan(task(path=path)))


def test_schema_describes_model_proposal_and_clarification():
    schema = PlanProposal.model_json_schema()
    assert schema['additionalProperties'] is False
    assert set(schema['properties']) == {'intent', 'questions', 'tasks'}
    assert schema['properties']['tasks']['maxItems'] == 12
    task_schema = schema['$defs']['WorkspaceTask']
    assert task_schema['additionalProperties'] is False
    assert task_schema['properties']['action']['enum'] == ['read', 'list']
    assert task_schema['properties']['expected']['enum'] == ['readable', 'listed', 'contains']

    state = create_state('Read the notes', plan(questions=['Which file?']), 1)
    assert state['status'] == 'blocked' and state['questions'] == ['Which file?']
    assert next_task(state) is None
    merge_replan(state, plan(task()))
    assert next_task(state)['id'] == 'notes'


def test_dependencies_budget_and_json_round_trip():
    proposed = PlanProposal.model_validate(plan(
        task(depends_on=['root'], expected='contains', value='Thursday at 18:00'),
        task('root', './', 'list'),
        task('optional', 'extra.txt', required=False),
    ))
    state = create_state('List then check the maintenance notes', proposed, 2)
    returned = next_task(state)
    assert (returned['id'], returned['path']) == ('root', '.')
    returned['path'] = 'elsewhere'
    assert next_task(state)['path'] == '.'
    with pytest.raises(ValueError, match='not runnable'):
        start_task(state, 'notes')
    assert state['remaining_budget'] == 2
    start_task(state, 'root')
    assert state['status'] == 'running' and state['remaining_budget'] == 1
    assert next_task(state) is None
    with pytest.raises(ValueError, match='not runnable'):
        start_task(state, 'optional')
    record_observation(state, 'root', evidence(action='list', path='.', text='notes.txt'))
    state = json.loads(json.dumps(state))
    assert next_task(state)['id'] == 'notes'
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence('receipt-2', text='Window: Thursday at 18:00.'))
    assert state['status'] == 'completed' and state['remaining_budget'] == 0
    assert next_task(state) is None
    assert [o['task_id'] for o in state['observations']] == ['root', 'notes']


@pytest.mark.parametrize('budget', [True, -1, '1'])
def test_executor_budget_must_be_nonnegative_integer(budget):
    with pytest.raises(ValueError, match='Budget'):
        create_state('Read the notes', plan(task()), budget)


def test_budget_exhaustion_does_not_prove_remaining_work():
    state = create_state('Read two notes', plan(task(), task('second', 'other.txt')), 1)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence())
    assert state['status'] == 'partial'
    assert next_task(state) is None
    with pytest.raises(ValueError, match='not runnable'):
        start_task(state, 'second')
    zero = create_state('Read the notes', plan(task()), 0)
    assert zero['status'] == 'blocked'
    assert next_task(zero) is None


@pytest.mark.parametrize('observation', [
    {},
    {key: value for key, value in evidence().items() if key != 'text'},
    evidence(action='list'),
    evidence(path='wrong.txt'),
    evidence(path='./notes.txt'),
    evidence(evidence_id=''),
    evidence(error='contradicts success'),
    evidence(ok='true'),
    evidence(complete=True),
])
def test_missing_malformed_or_mismatched_evidence_leaves_attempt_unproved(observation):
    state = create_state('Read the notes', plan(task()), 1)
    with pytest.raises(ValueError, match='not running'):
        record_observation(state, 'notes', evidence())
    start_task(state, 'notes')
    before = deepcopy(state)
    with pytest.raises(ValueError):
        record_observation(state, 'notes', observation)
    assert state == before
    record_observation(state, 'notes', evidence())
    assert state['status'] == 'completed'


@pytest.mark.parametrize(('expected', 'fields', 'reason'), [
    ('readable', {'ok': False, 'text': 'Thursday', 'error': {'code': 'UNAVAILABLE'}}, 'execution_failed'),
    ('readable', {'truncated': True, 'text': 'Thursday'}, 'truncated'),
    ('contains', {'text': 'THURSDAY'}, 'literal_absent'),
    ('contains', {'text': 'Thursday', 'truncated': True}, 'truncated'),
    ('listed', {'truncated': True}, 'truncated'),
])
def test_unproved_predicates_are_saved_as_failures(expected, fields, reason):
    action, path = ('list', '.') if expected == 'listed' else ('read', 'notes.txt')
    value = 'Thursday' if expected == 'contains' else None
    state = create_state('Verify notes', plan(task(path=path, action=action, expected=expected, value=value)), 1)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence(action=action, path=path, **fields))
    assert state['status'] == 'failed'
    assert state['tasks'][0]['reason'] == reason
    assert state['observations'][0]['evidence_id'] == 'receipt-1'


@pytest.mark.parametrize('primary_ok', [True, False])
def test_required_recovery_is_active_only_after_measured_failure(primary_ok):
    proposal = plan(
        task(required=False, expected='contains', value='Thursday'),
        task('backup', 'backup.txt', depends_on=['notes'], condition='on_failure'),
    )
    state = create_state('Verify maintenance notes or recover from backup', proposal, 2)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence(text='Thursday' if primary_ok else 'Friday'))
    if primary_ok:
        assert state['tasks'][1]['reason'] == 'inactive'
    else:
        assert next_task(state)['id'] == 'backup'
        start_task(state, 'backup')
        record_observation(state, 'backup', evidence('receipt-2', path='backup.txt'))
    assert state['status'] == 'completed'


def test_failed_required_dependency_is_not_replaced_by_optional_recovery():
    proposal = plan(
        task(),
        task('after', 'after.txt', depends_on=['notes']),
        task('backup', 'backup.txt', required=False, depends_on=['notes'], condition='on_failure'),
    )
    state = create_state('Read the original and then the next file', proposal, 3)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence(ok=False, error='missing'))
    assert state['tasks'][1]['reason'] == 'dependency'
    assert next_task(state)['id'] == 'backup'
    start_task(state, 'backup')
    record_observation(state, 'backup', evidence('receipt-2', path='backup.txt'))
    assert state['status'] == 'partial'
    assert next_task(state) is None


def test_interrupt_preserves_proof_budget_and_requires_fresh_receipt_on_resume():
    proposal = plan(task(), task('second', 'other.txt', depends_on=['notes']))
    state = create_state('Read two notes', proposal, 3)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence())
    start_task(state, 'second')
    with pytest.raises(ValueError, match='in-flight'):
        merge_replan(state, proposal)
    interrupt(state)
    assert state['status'] == 'interrupted'
    assert state['tasks'][1]['status'] == 'interrupted'
    assert state['remaining_budget'] == 1
    assert next_task(state) is None
    with pytest.raises(ValueError, match='not running'):
        record_observation(state, 'second', evidence('late', path='other.txt'))

    state = json.loads(json.dumps(state))
    merge_replan(state, proposal)
    assert state['tasks'][0]['status'] == 'complete'
    assert state['tasks'][0]['evidence_id'] == 'receipt-1'
    assert next_task(state)['id'] == 'second'
    start_task(state, 'second')
    with pytest.raises(ValueError, match='already been recorded'):
        record_observation(state, 'second', evidence(path='other.txt'))
    record_observation(state, 'second', evidence('receipt-2', path='other.txt'))
    assert state['status'] == 'completed'
    assert state['remaining_budget'] == 0
    assert state['tasks'][1]['attempts'] == 2
    assert [o['evidence_id'] for o in state['observations']] == ['receipt-1', 'receipt-2']


def test_additive_replan_cannot_drop_redefine_or_duplicate_existing_work():
    proposal = plan(task())
    state = create_state('Read the notes', proposal, 5)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence(ok=False, error='missing'))
    for patch in [plan(task(path='other.txt')), plan(task('renamed', './notes.txt'))]:
        before = deepcopy(state)
        with pytest.raises(ValueError):
            merge_replan(state, patch)
        assert state == before

    merge_replan(state, proposal)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence('receipt-2', ok=False, error='missing'))
    merge_replan(state, plan(task('other', 'other.txt')))
    assert next_task(state)['id'] == 'other'
    start_task(state, 'other')
    record_observation(state, 'other', evidence('receipt-3', path='other.txt'))
    merge_replan(state, proposal)
    assert next_task(state) is None
    assert state['status'] == 'partial' and state['remaining_budget'] == 2
    assert state['tasks'][0]['attempts'] == 2
    assert [o['evidence_id'] for o in state['observations']] == ['receipt-1', 'receipt-2', 'receipt-3']


def test_recovery_waits_for_dependencies_and_does_not_treat_interrupt_as_failure():
    primary = task(required=False)
    second = task('second', 'other.txt', required=False)
    backup = task('backup', 'backup.txt', depends_on=['notes', 'second'], condition='on_failure')
    state = create_state('Check the files and recover when needed', plan(primary, second, backup), 4)
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence(ok=False, error='missing'))
    with pytest.raises(ValueError, match='not runnable'):
        start_task(state, 'backup')
    start_task(state, 'second')
    interrupt(state)

    merge_replan(state, plan(backup, primary, second))
    assert next_task(state)['id'] == 'notes'
    start_task(state, 'notes')
    record_observation(state, 'notes', evidence('second-failure', ok=False, error='missing'))
    assert next_task(state)['id'] == 'second'
    start_task(state, 'second')
    interrupt(state)
    merge_replan(state, plan(backup, primary, second))
    assert state['status'] == 'blocked'
    assert state['tasks'][2]['reason'] == 'dependency'
    assert next_task(state) is None
    assert len(state['observations']) == 2
