# BlackBox continuous development

State: active
Phase: 6 — Workspace usability and reliability
Issue: planner-path-measurement
Consecutive failures: 0
Lease owner: ac0013b2-aa40-41d9-b939-817f4724a364
Lease expires UTC: 2026-12-13T09:00:35Z

## Next prompt

Run `PYTHONPATH=backend python -m scripts.qa_planner_latency qwen2.5:0.5b --compare-path` on an idle local provider. Record residency, outcomes and timings in docs/phase5-local-planning-benchmark.md and note shared prefix and fixed order. No plan execution.

## Phase 6 backlog

Goal — make common workspace interactions reliable across keyboard, touch and interrupted sessions.

1. Done in 4c6f9dd. Three focus cases failed before the fix. All 13 Playwright panel and mobile-scroll tests passed after it, including Escape, Close, draft retention and pending approval. Frontend build and 14 unit tests passed.
2. Done in fbf3819. Three tests passed with `python -m pytest -q tests/integration/test_workspace_history.py`. Index commands distinguish punctuation, Unicode and repeated spaces, recover the correct session receipt, disclaim freshness and issue no new tool calls.
3. Instrumented in b52ff85. Run `PYTHONPATH=backend python -m scripts.qa_planner_latency qwen2.5:0.5b --compare-path` on an idle local provider. Record residency, outcomes and timings in docs/phase5-local-planning-benchmark.md and note shared prefix and fixed order. No plan execution.
4. Review measured outcomes and outstanding evidence, then plan and begin the next useful phase under docs/continuous-development.md.

## Phase 7 backlog — Reliable receipt recovery

Goal — make every command listed by /history resolve to its displayed session receipt even after interruptions or damaged records, without reading files or replaying actions.

1. Align bounded fallback. The index inspects 40 candidate receipts but exact recall inspects only eight, so a valid receipt behind eight newer malformed ones may be advertised and then missed. Reproduce with strict validation failures in SQLite. Verify the last eligible slot, the first slot outside the bound and equal-time ordering. Keep path filtering before the limit and run unit plus integration history tests.
2. Check commands that cannot round-trip. The parser strips outer whitespace while the index prints it and permits Unicode line separators. Use synthetic near-matching names. Omit ambiguous index entries if reproduced, preserve ordinary Unicode and internal spaces and ensure sanitized output cannot point at a different receipt.
3. Verify recovery after reopening the database and applying retention. Existing storage tests cover generic messages. Check historical lookup across restart, a separate session and deletion, require no stale results or orphaned receipts, and document observed limits in README.md.

First prompt — seed a local test database with one valid workspace.read followed by eight and then 39 newer candidates with the same path but invalid strict output. Compare /history with /history note.txt. Repair any divergence in backend/blackbox/core/workspace_history.py with a shared finite window and rerun tests/integration/test_workspace_history.py and the new unit cases.

## Deferred decisions and evidence

- Physical iPhone Safari acceptance for candidate 557b793 requires real device observations. Follow docs/phase5-release-review.md when evidence is available. Emulation cannot close this item.
- Release sign-off for 557b793 remains with the user. Seven earlier planning failures remain unresolved. Keep the release on hold and leave offensive work outside scope. No merge or deployment is authorized.

## Recovery

Last verified milestone 4c6f9dd. In frontend, npm run build, npm test and npm run test:e2e -- workspace-panels mobile-scroll passed. Manual opens in app.tsx and workspace-panels.tsx now focus Close. Dismissal restores a visible opener. Automatic reveals are separate. All 20 planner tests passed with python -m pytest -q tests/unit/test_{planner_latency,local_planning_benchmark}.py. Local measurement pending.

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
