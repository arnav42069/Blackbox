# BlackBox continuous development

State: active
Phase: 11 — Recovery after interrupted session creation
Issue: confirmed-create-refresh-failure
Consecutive failures: 0
Lease owner: d4d6c1c1-2961-4ee8-ab4c-bd7c98346b76
Lease expires UTC: 2026-12-13T09:20:01Z

## Next prompt

In tests/e2e/session-creation.spec.ts use the local Playwright fixture. Allow one synthetic session POST, fail its following list GET with 503, and check that the saved session is listed and selected while the previous draft remains separate. Compare with response loss after a successful POST. Repair only demonstrated failures in frontend/src/app.tsx. Do not retry writes. Run the dashboard build, unit and navigation checks.

## Phase 11 backlog — Recovery after interrupted session creation

Goal — keep a confirmed new conversation reachable when the follow-up refresh fails, preserve other drafts and prevent accidental duplicate requests.

1. The POST /api/sessions response contains the saved session, but frontend/src/app.tsx waits for a list refresh before selection. Mock a 503 on the following list GET only. Expect one POST, a visible selected new session, no copied draft and a truthful refresh warning. Verify the old draft by switching back. Preserve the 200-row limit and avoid duplicates.
2. Drop the response to a committed synthetic POST. Existing mobile-reconnection coverage checks messages. Verify the creation warning indicates uncertain delivery, no automatic retry occurs and the original draft survives. Confirm a normal reload shows the saved session only once.
3. Delay the failed refresh across a later manual selection. Keep the later draft and selection, expose the confirmed new session, and avoid reviving stale sidebar entries. Rerun session-selection and session-deletion with the new tests.

## Phase 10 results

Done in 1567f97 and 0622895. Selection tests preserved the latest row, draft and activity for delayed success and failure. Stale sidebar reads previously hid a new session or restored a deleted row. A delayed create also navigated over an explicit selection. The dashboard now discards obsolete list responses and selects a created session only while its request owns navigation.

## Phase 9 results

Done in 80d75c7. A confirmed DELETE followed by a failed list refresh left the deleted draft visible. frontend/src/app.tsx now clears confirmed deletions before refreshing and respects pending or completed selection of another session. tests/e2e/session-deletion.spec.ts covers rejected deletion, draft and activity cleanup, URL revocation, delayed response, and both empty and nonempty list fallbacks with mocked deletes. No user data deleted.

## Phase 8 results

Done in 07620e1. A stable ID and aria-controls in frontend/src/app.tsx and workspace-panels.tsx restore the remounted review opener. The pending review test passed after a baseline failure. Chromium also passed both docking cases with drafts, unrelated focus and adjusted widths preserved, and Settings over Activity dismissed one layer per Escape. Settings is disabled during review, so pending approval was checked separately without granting it.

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

Reproduced the missing row at adc3581. A confirmed POST and 503 list refresh showed two rows instead of three. Lost POST response correctly warned about uncertainty and did not resend. Local edits to frontend/src/app.tsx and tests/e2e/session-creation.spec.ts are under test. On list failure after a confirmed save, retain a deduplicated row capped at 200, warn and only select if the create still owns navigation. Preserve pairing expiration. Run npm run build, npm test and npm run test:e2e -- session-creation session-selection session-deletion. Recreate local changes if absent.

Last verified code 0622895. Three regressions failed before the fix. In frontend, npm run build, npm test (14 passed) and npm run test:e2e -- session-selection session-deletion chat-tool-loop -g 'selection|deletion|delayed send' (11 passed) verified frontend/src/app.tsx and tests/e2e/session-selection.spec.ts. Use a private BLACKBOX_QA_REPORT and BLACKBOX_QA_PYTHON set to the project interpreter.

Previous milestone 1567f97. In frontend, npm run test:e2e -- session-selection session-deletion passed 7 cases.

Previous milestone 80d75c7. Frontend npm run build and all 14 unit tests passed. Seven mobile-terminal tests passed. A combined run had one failure in a new preview assertion because a blob fetch failed even for a retained preview. The test now observes URL.revokeObjectURL directly. All five deletion cases passed with npm run test:e2e -- session-deletion. The delayed-send regression in chat-tool-loop passed separately.

Previous milestone 07620e1. In frontend, npm run build and npm test passed (14 unit tests). npm run test:e2e -- workspace-panels mobile-scroll passed 14 tests, and npm run test:e2e -- workspace-focus passed 3 tests. Use BLACKBOX_QA_PYTHON pointing at the project interpreter and a private temporary BLACKBOX_QA_REPORT. Physical Safari still unverified.

Previous milestone be3f08a. Three history regression cases failed before the fix. All 11 passed after with python -m pytest -q tests/unit/test_receipt_recovery.py tests/integration/test_workspace_history.py tests/unit/test_storage.py. Files changed in backend/blackbox/core/workspace_history.py, README.md and the new recovery test. In frontend, npm run build, npm test and npm run test:e2e -- workspace-panels mobile-scroll passed. Manual opens in app.tsx and workspace-panels.tsx now focus Close. Dismissal restores a visible opener. Automatic reveals are separate. All 20 planner tests passed with python -m pytest -q tests/unit/test_{planner_latency,local_planning_benchmark}.py. Local measurement recorded in docs/phase5-local-planning-benchmark.md.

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
