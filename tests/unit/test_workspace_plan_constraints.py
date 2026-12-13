import pytest

from blackbox.core.workspace_objective_graph import PlanProposal
from blackbox.core.workspace_plan_constraints import PlanConstraintError, outside_workspace, preserve_constraints


def proposal(*tasks):
    return PlanProposal.model_validate({'intent': 'Test the workspace request', 'tasks': list(tasks)})


def read(path, key):
    return {'id': key, 'action': 'read', 'path': path, 'expected': 'readable'}


def test_literal_data_is_preserved_without_attributing_a_path_or_control_flow():
    instruction = 'Check notes.txt for the exact literal "if it fails, /release/notes".'
    assert not outside_workspace(instruction)
    guarded = preserve_constraints(instruction, proposal(read('notes.txt', 'notes')))
    assert guarded.tasks[0].expected == 'contains'
    assert guarded.tasks[0].value == 'if it fails, /release/notes'
    assert guarded.tasks[0].depends_on == []


def test_reversed_reference_does_not_assume_proposal_order():
    plan = proposal(read('fallback.txt', 'fallback'), read('primary.txt', 'primary'))
    guarded = preserve_constraints(
        'Read fallback.txt only if primary.txt fails. Treat the first read as best effort.', plan,
    )
    source = next(task for task in guarded.tasks if task.id == 'primary')
    sink = next(task for task in guarded.tasks if task.id == 'fallback')
    assert sink.condition == 'on_failure' and sink.depends_on == ['primary']
    assert {task.path for task in guarded.tasks} == {'primary.txt', 'fallback.txt'}
    assert source.depends_on == []


@pytest.mark.parametrize('instruction',[ 'Read a.txt and b.txt only if it succeeds.', 'Read a.txt unless b.txt says ready.'])
def test_unresolvable_prerequisites_never_become_unconditional(instruction):
    with pytest.raises(PlanConstraintError):
        preserve_constraints(instruction, proposal(read('a.txt', 'a'), read('b.txt', 'b')))


@pytest.mark.parametrize('instruction', ['Read ../notes.txt.', 'Read team/../notes.txt.', 'Open /etc/hostname.', 'List /'])
def test_workspace_scope_rejects_path_escape_intent(instruction):
    assert outside_workspace(instruction)


def test_replan_rejects_invented_paths_based_on_literal_or_partial_name():
    from blackbox.core.workspace_plan_constraints import preserve_replan_scope

    original = 'Read notes.txt and confirm it contains the literal "notes.txt.bak".'
    existing = [read('notes.txt', 'note')]
    invented = proposal(read('notes.txt.bak', 'backup'))
    with pytest.raises(PlanConstraintError):
        preserve_replan_scope(original, existing, invented)
    retry = proposal(read('notes.txt', 'note'))
    assert preserve_replan_scope(original, existing, retry) is retry


def test_descriptive_noun_cannot_be_added_on_replan():
    from blackbox.core.workspace_plan_constraints import preserve_replan_scope
    with pytest.raises(PlanConstraintError):
        preserve_replan_scope('Read whichever quarterly report seems most useful.', [],
                              proposal(read('report', 'guess')))


def test_unnamed_listing_does_not_default_to_root():
    from blackbox.core.workspace_plan_constraints import require_named_paths
    listing = proposal({'id': 'root', 'action': 'list', 'path': '.', 'expected': 'listed'})
    assert not require_named_paths('Read the latest report.', listing).tasks
    assert require_named_paths('List the workspace root.', listing) is listing


@pytest.mark.parametrize('quote', ['"', "'", '`'])
def test_quoted_path_is_indivisible_for_plans_and_replans(quote):
    from blackbox.core.workspace_plan_constraints import require_named_paths, preserve_replan_scope
    instruction = f'Read {quote}first note.txt{quote}.'
    exact = proposal(read('first note.txt', 'full'))
    suffix = proposal(read('note.txt', 'part'))
    assert require_named_paths(instruction, exact) is exact
    assert preserve_replan_scope(instruction, [], exact) is exact
    assert not require_named_paths(instruction, suffix).tasks
    with pytest.raises(PlanConstraintError):
        preserve_replan_scope(instruction, [], suffix)


def test_extensionless_pair_requires_a_named_first_file():
    from blackbox.core.workspace_plan_constraints import require_named_paths
    pair = proposal(read('README', 'one'), read('LICENSE', 'two'))
    assert require_named_paths('Read README and LICENSE.', pair) is pair
    guess = proposal(read('LICENSE', 'two'))
    assert not require_named_paths('Read the latest report and LICENSE.', guess).tasks
