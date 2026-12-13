# BlackBox continuous development

State: active
Phase: 8 — Keyboard access to pending reviews
Issue: pending-review-focus
Consecutive failures: 1
Lease owner: 801bd4a4-0304-45e3-be17-52eefad09eb5
Lease expires UTC: 2026-12-13T09:10:14Z

## Next prompt

Resume the failing local test in tests/e2e/workspace-panels.spec.ts or recreate it if absent. In frontend/src/app.tsx and workspace-panels.tsx, identify the remounted review trigger and prefer it on dismissal when it initiated the open. Keep a visible fallback if it disappears. At 390px use the synthetic Playwright fixture to request local memory diagnostics. Verify Activity opens automatically without focusing Close or accepting anything. Dismiss, reopen from Awaiting approval by keyboard, press Escape and check focus returns to that same remounted button. Verify the approval remains pending. Repair only demonstrated focus gaps, then build and run workspace-panels and mobile-scroll tests. Never issue an approval in this new case.

## Phase 8 backlog

Goal — keyboard users can return to the pending review and keep their place across layout changes.

1. Reproduced at e22cec2. Repair the pending review focus sequence above. The existing tests cover ordinary edge and toolbar controls. The review button in frontend/src/app.tsx unmounts on open and lacks the aria-controls attribute used for fallback focus.
2. Test rotation with an open manual drawer. The resize effect clears drawer state on docking. Verify focus lands on a visible control, text drafts persist, an unrelated focused composer keeps focus and saved desktop widths remain unchanged. Cover both sides in Chromium.
3. Test Escape with an active dialog and underlying drawer. The current handler checks for a dialog. Verify one Escape only dismisses the top layer and does not accept a pending action. Preserve approval boundaries and review outcomes before choosing the next phase.

## Phase 6 backlog

Goal — make common workspace interactions reliable across keyboard, touch and interrupted sessions.

1. Done in 4c6f9dd. Three focus cases failed before the fix. All 13 Playwright panel and mobile-scroll tests passed after it, including Escape, Close, draft retention and pending approval. Frontend build and 14 unit tests passed.
2. Done in fbf3819. Three tests passed with `python -m pytest -q tests/integration/test_workspace_history.py`. Index commands distinguish punctuation, Unicode and repeated spaces, recover the correct session receipt, disclaim freshness and issue no new tool calls.
3. Done in b52ff85 and 18bd323. The --compare-path probe produced three correct plans. Warm input processing was 0.466 s repeated and 1.994 s changed. Shared prefixes, order and overlapping test load preclude broad performance claims.
4. Reviewed benchmark and receipt lookup evidence and started Phase 7.

## Phase 7 backlog — Reliable receipt recovery

Goal — make every command listed by /history resolve to its displayed session receipt even after interruptions or damaged records, without reading files or replaying actions.

1. Done in be3f08a. Reproduced index and exact lookup divergence behind 8 and 39 malformed records. Both now use a 40-candidate limit. Equal-time ordering and the outside boundary passed.
2. Done in be3f08a. Reproduced ambiguous commands. Excluded paths that change on trimming or sanitization and those with line breaks. Existing Unicode and repeated-space checks passed.
3. Done in be3f08a. Reopened database preserved the correct receipt and session isolation. Retention removed it. README updated.

## Deferred decisions and evidence

- Physical iPhone Safari acceptance for candidate 557b793 requires real device observations. Follow docs/phase5-release-review.md when evidence is available. Emulation cannot close this item.
- Release sign-off for 557b793 remains with the user. Seven earlier planning failures remain unresolved. Keep the release on hold and leave offensive work outside scope. No merge or deployment is authorized.

## Recovery

Recovered the failing test at d357be2. Local changes assign stable IDs to remounted edge and review buttons in frontend/src/app.tsx and workspace-panels.tsx, match the visible opener before falling back and connect review to Activity via aria-controls. Dashboard build and frontend unit tests completed. Regression checks in progress. If interrupted, recreate local tests/e2e/workspace-focus.spec.ts for both sides docking from 390 to 1400px, preserving manually adjusted widths, drafts and unrelated composer focus. Also open Settings over Activity in an idle session and check two Escape presses dismiss one layer each. Settings is disabled during approval. Keep the live pending review test separate.

Phase 8 baseline at e22cec2 — one failure with `npm run test:e2e -- workspace-panels -g 'pending review restores'` in frontend. Automatic reveal, manual reopening and pending visibility passed. After Escape the Awaiting approval button was visible but failed toBeFocused. No approval granted. Only this new test is local and unpublished. No Phase 8 application edits yet. Use the synthetic fixture with BLACKBOX_QA_PYTHON set to the project Python and BLACKBOX_QA_REPORT set to a private temporary directory. Publish test and fix together after regression checks.

Last verified milestone be3f08a. Three history regression cases failed before the fix. All 11 passed after with python -m pytest -q tests/unit/test_receipt_recovery.py tests/integration/test_workspace_history.py tests/unit/test_storage.py. Files changed in backend/blackbox/core/workspace_history.py, README.md and the new recovery test. In frontend, npm run build, npm test and npm run test:e2e -- workspace-panels mobile-scroll passed. Manual opens in app.tsx and workspace-panels.tsx now focus Close. Dismissal restores a visible opener. Automatic reveals are separate. All 20 planner tests passed with python -m pytest -q tests/unit/test_{planner_latency,local_planning_benchmark}.py. Local measurement recorded in docs/phase5-local-planning-benchmark.md.

The automated Phase 5 backlog is complete. On 2026-12-13 the isolated lifecycle rerun passed 26/26 in 127.69 seconds after a fresh build. No changes to code, test deadlines or identity checks were needed in this run. The earlier fixture startup timeouts did not recur. The review document contains the command and all test-call durations. Physical iPhone testing and human review remain open. Seven earlier planning failures were not retested.

## Verified milestones

- 557b793 extended the queued stop lock wait. Isolated wheel checks passed. The complete CLI lifecycle suite subsequently passed in a single run.
- f871cba corrected scoped smoke-test pairing and filename matching. All 75 focused tests passed.

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Phase 5 record

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Done in ebc2d2f. See docs/phase5-local-planning-benchmark.md for cold and warm results and cache limitations.
4. Done in d404ec3. /history lists up to five distinct recent paths with UTC receipt metadata and no excerpts. Both tests in tests/integration/test_workspace_history.py passed, including cross-session isolation and malformed receipt fallback.
5. Simulated keyboard, landscape and Activity regression checks passed in 912ab9b. Physical iPhone acceptance remains pending.
6. Candidate notes and focused evidence prepared in docs/phase5-release-review.md. Isolated lifecycle rerun passed. Release held for human review. Physical acceptance and seven historical planning failures remain open.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
