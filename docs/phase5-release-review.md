# BlackBox Phase 5 candidate review

**Status — development branch only.** Review the changes from `67e27c4` through `557b793` on `dev/blackbox-continuous`. The branch has no release tag or production deployment from this cycle.

## What changed

- Workspace planning asks for clarification when proposed file paths cannot be matched to the request. Quote ambiguous extensionless names. A revised plan needs approval of its own revision.
- The planner checks the context estimate before retrying, omits optional examples when needed, and rejects incomplete structured replies. A conservative estimate can reject text that a particular tokenizer would fit.
- Send `/history` for recent successful reads in the current session. Send `/history notes/agenda.md` for a recorded excerpt with its receipt and timestamp. Request a fresh read for current contents.
- On touch devices the composer now limits its height when the keyboard leaves a short chat pane. The transcript loses excess padding while space is constrained.

[Planner recovery results](phase5-planner-recovery.md) and [local planning benchmarks](phase5-local-planning-benchmark.md) describe the synthetic model probes. Performance on repeated prompts depends on caching. The compact prompt experiment did not change production inference settings.

## Candidate verification

On 2026-12-13 the production frontend build and release asset validation passed, along with 14 frontend unit tests, 329 Python unit tests, 34 model capability tests, 9 workspace QA reporting tests, 91 focused Python tests and 17 Playwright tests across mobile-scroll, mobile-terminal and workspace-panels. The focused Python selection below includes integration and unit tests. Avoid adding its count to totals from other suites.

The browser fixture uses synthetic session data and the current checkout's backend. The original landscape test passed before the change. A new 12-line draft test exposed the input extending to 255.59 CSS pixels when only 190 were visible. Tests now simulate visual viewport height changes and a 12-pixel scroll offset in portrait and landscape, verify the input and Run button fit, and check focus and text after restoration. Gesture coverage includes independent session, transcript and Activity scrolling, drawer dismissal and rotation.

Run from the checkout with Python and frontend dependencies installed, Chromium available, and the project's Python environment active. Keep browser artifacts private.

```bash
make build
PYTHONPATH=backend python -m blackbox.release_assets
npm --prefix frontend test
export BLACKBOX_QA_PYTHON="$(command -v python)"
export BLACKBOX_QA_REPORT="$(mktemp -d)"
npm --prefix frontend run test:e2e -- mobile-scroll mobile-terminal workspace-panels
PYTHONPATH=backend python -m pytest -q tests/unit
PYTHONPATH=backend python -m pytest -q tests/qa/test_workspace_runner.py
PYTHONPATH=backend python -m pytest -q tests/integration/test_capability_verification.py
PYTHONPATH=backend python -m pytest -q tests/unit/test_{local_planning_benchmark,planner_latency,workspace_plan_constraints}.py tests/integration/test_{workspace_history,workspace_structured_proposals,ez_local,host_assessment,local_diagnostic_consent,local_automation}.py
```

## Lifecycle and installed launcher verification

Run after `make build` from the checkout root. The tests launch disposable processes from outside the project directory. Use an absolute import path to prevent an editable installation in a different checkout from taking precedence.

```bash
(
  set -e
  umask 077
  scratch=$(mktemp -d /tmp/blackbox-lifecycle.XXXXXXXX)
  export HOME="$scratch/home" TMPDIR="$scratch" PYTHONPATH="$PWD/backend"
  mkdir "$HOME"
  python -m blackbox.release_assets
  python -m pytest -q tests/integration/test_cli_lifecycle.py --durations=0 --tb=short \
    --disable-warnings --junitxml="$scratch/check.xml"
)
```

On 2026-12-13 the initial run passed 25 of 26 cases. A concurrent stop reached the five-second lock timeout while restart was still active. The same case failed again in isolation. The candidate change extends only the stop controller's lock wait to 30 seconds. The identity, process handle and escalation checks remain unchanged.

With the lock change in `557b793`, the queued stop passed. The full rerun passed 24 of 26 tests. Two fixtures timed out during initial startup before the escalation and concurrent restart assertions. Both passed when repeated together using the same temporary environment.

```bash
PYTHONPATH="$PWD/backend" python -m pytest -q tests/integration/test_cli_lifecycle.py -k 'real_sigkill_escalation or concurrent_restart_does_not_duplicate'
```

### Isolated lifecycle rerun on 2026-12-13

**All 26 cases passed together in 127.69 seconds** with five warnings and no skipped tests. The checkout matched `557b793` for the backend, frontend, scripts and tests. A new frontend build completed before starting pytest. A subprocess launched from outside the checkout confirmed the candidate backend and dashboard paths. No other build or test workload ran alongside this suite.

The queued stop completed in 9.00 seconds. Both previously intermittent cases passed with the original eight-second fixture readiness limit. The durations below measure entire test calls, including operations after startup. They do not measure readiness alone. The startup timeouts did not recur, so their cause remains unconfirmed.

<details>
<summary>Pytest call durations, excluding setup and teardown</summary>

| Case | Seconds |
| --- | ---: |
| `test_kill_waits_for_concurrent_restart_without_duplicate` | 9.00 |
| `test_startup_failure_has_no_child_orphan` | 8.49 |
| `test_concurrent_restart_does_not_duplicate` | 8.27 |
| `test_stale_registration_does_not_block_verified_lock_owner[restart]` | 7.68 |
| `test_restart_retains_files_sessions_and_execution_checkpoints` | 7.29 |
| `test_multiple_instances_targeted_stop` | 7.03 |
| `test_restart_preserves_browser_trust_and_revokes_scope` | 6.55 |
| `test_restart_override_model_and_port` | 6.34 |
| `test_starting_backend_does_not_retain_lifecycle_lock[restart]` | 5.93 |
| `test_real_sigkill_escalation` | 5.50 |
| `test_status_reports_process_lock_port_and_instance_health` | 5.17 |
| `test_real_kill_from_unrelated_directory` | 5.16 |
| `test_restart_port_conflict_preserves_running_backend` | 5.12 |
| `test_restart_without_instance_runs_foreground` | 3.99 |
| `test_legacy_backend_holding_old_control_lock_can_be_stopped` | 3.04 |
| `test_interpreter_alias_can_stop_occupied_server_lock` | 2.64 |
| `test_legacy_backend_without_record_is_proven_by_lock` | 2.38 |
| `test_shutdown_drains_an_open_browser_event_stream` | 2.36 |
| `test_stale_registration_does_not_block_verified_lock_owner[kill]` | 2.35 |
| `test_starting_backend_does_not_retain_lifecycle_lock[kill]` | 1.99 |
| `test_help_and_offline_doctor_are_backward_compatible` | 1.21 |
| `test_stale_instance_cleans_only_its_tagged_orphaned_tool` | 1.13 |
| `test_status_reports_unknown_lock_owner_without_removing_lock` | 0.98 |
| `test_status_never_creates_missing_data_directory` | 0.92 |
| `test_unrelated_process_holding_named_lock_never_killed` | 0.45 |
| `test_stale_pid_and_lock_files` | 0.41 |

</details>

Separately, a temporary Python 3.12 installation of the wheel built from `912ab9b` passed revision and dashboard asset checks. The launcher smoke test originally assumed the pairing link appeared in the first three startup lines. With the revised smoke script in `f871cba`, pairing, authentication, local Ollama discovery and session creation passed from a temporary home. A second offline wheel built from the `557b793` Git archive and the same frontend bundle also passed installed revision, packaged asset, health, pairing, authentication, discovery and session creation checks in a separate temporary home. Neither wheel was published.

Review of workspace filenames exposed two regressions. Four new tests reproduced them before the fix. The planner now matches a quoted name as a whole and accepts a second extensionless name in requests such as “Read README and LICENSE.” All 75 cases in the following selection passed at `f871cba`.

```bash
PYTHONPATH="$PWD/backend" python -m pytest -q tests/unit/test_{workspace_plan_constraints,local_planning_benchmark}.py tests/integration/test_{workspace_structured_proposals,local_automation}.py
```

## Physical iPhone acceptance still required

Use a private development session with disposable data. Record device model, iOS, browser version and candidate commit. Do not include pairing links or credentials.

1. In portrait, focus the composer and type a multiline draft with the native keyboard visible. Check the insertion point, last line and Run control remain reachable.
2. Rotate into landscape, edit the same draft and dismiss the keyboard. Confirm the text survives and the composer returns to its normal height.
3. With a long transcript and enough sessions and Activity entries to overflow, swipe each pane separately. Verify the other panes stay put, the page does not scroll, and the drawer can be closed.
4. Rotate back to portrait and reopen Activity. Confirm the reading position remains usable and the controls clear the safe areas. Record any clipping or gesture conflict and its reproduction steps.

## Release decision

Hold for device acceptance and review of unresolved failures. Seven planning tests failed in an earlier full run. The focused checks do not establish a clean full suite. The host receipt tests use simulated command results and separately verify that missing checks cause partial status. No production approval or deployment is implied.
