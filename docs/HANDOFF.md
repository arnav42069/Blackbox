# BlackBox continuous development

State: active
Phase: 6 — Workspace usability and reliability
Issue: drawer-keyboard-navigation
Consecutive failures: 0
Lease owner: ac0013b2-aa40-41d9-b939-817f4724a364
Lease expires UTC: 2026-12-13T09:00:35Z

## Next prompt

Check keyboard focus in the Sessions and Activity drawers using the synthetic Playwright fixture at 390 and 844 CSS pixels. Inspect frontend/src/workspace-panels.tsx and tests/e2e/workspace-panels.spec.ts. Test opening by keyboard, reaching drawer controls, dismissing with Escape or Close and returning focus to a visible trigger. Check the focused element after the edge trigger unmounts. Fix verified gaps only. Preserve touch scrolling, automatic approval visibility and pending drafts. Build the dashboard and run focused panel and mobile regression tests. If already correct, record evidence and proceed to the next item.

## Phase 6 backlog

Goal — make common workspace interactions reliable across keyboard, touch and interrupted sessions.

1. Verify and repair responsive drawer focus as described above. Existing mobile checks cover gestures and visibility.
2. Done in fbf3819. Three tests passed with `python -m pytest -q tests/integration/test_workspace_history.py`. Index commands distinguish punctuation, Unicode and repeated spaces, recover the correct session receipt, disclaim freshness and issue no new tool calls.
3. Instrumented in b52ff85. Run `PYTHONPATH=backend python -m scripts.qa_planner_latency qwen2.5:0.5b --compare-path` on an idle local provider. Record residency, outcomes and timings in docs/phase5-local-planning-benchmark.md and note shared prefix and fixed order. No plan execution.
4. Review measured outcomes and outstanding evidence, then plan and begin the next useful phase under docs/continuous-development.md.

## Deferred decisions and evidence

- Physical iPhone Safari acceptance for candidate 557b793 requires real device observations. Follow docs/phase5-release-review.md when evidence is available. Emulation cannot close this item.
- Release sign-off for 557b793 remains with the user. Seven earlier planning failures remain unresolved. Keep the release on hold and leave offensive work outside scope. No merge or deployment is authorized.

## Recovery

Last verified milestone b52ff85. All 20 tests passed with python -m pytest -q tests/unit/test_{planner_latency,local_planning_benchmark}.py. The optional third request in scripts/qa_planner_latency.py checks a different path without changing the budget. Build and 14 frontend unit tests passed. Browser regression run underway. Keyboard work in frontend/src/app.tsx, frontend/src/workspace-panels.tsx and tests/e2e/workspace-panels.spec.ts remains local. Reproduce the three failing keyboard cases by pressing Enter to open each drawer at the specified widths and asserting focus on Close. Track the manual opener, restore it or a visible remounted trigger on dismissal, and leave automatic reveals alone. Updated divider callers after the initial type check. Run npm run build, npm test and npm run test:e2e -- workspace-panels mobile-scroll in frontend.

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
