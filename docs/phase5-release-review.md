# BlackBox Phase 5 candidate review

**Status — development branch only.** Review the changes from `67e27c4` through `912ab9b` on `dev/blackbox-continuous`. The branch has no release tag or production deployment from this cycle.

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

## Physical iPhone acceptance still required

Use a private development session with disposable data. Record device model, iOS, browser version and candidate commit. Do not include pairing links or credentials.

1. In portrait, focus the composer and type a multiline draft with the native keyboard visible. Check the insertion point, last line and Run control remain reachable.
2. Rotate into landscape, edit the same draft and dismiss the keyboard. Confirm the text survives and the composer returns to its normal height.
3. With a long transcript and enough sessions and Activity entries to overflow, swipe each pane separately. Verify the other panes stay put, the page does not scroll, and the drawer can be closed.
4. Rotate back to portrait and reopen Activity. Confirm the reading position remains usable and the controls clear the safe areas. Record any clipping or gesture conflict and its reproduction steps.

## Release decision

Hold for device acceptance and review of unresolved failures. Seven planning tests failed in an earlier full run. The focused checks do not establish a clean full suite. The host receipt tests use simulated command results and separately verify that missing checks cause partial status. No production approval or deployment is implied.
