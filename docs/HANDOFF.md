# BlackBox continuous development

State: active
Issue: mobile-layout
Consecutive failures: 0
Lease owner: 6ca8a20f-bcc2-46e9-a29b-ec98c270ea7e
Lease expires UTC: 2026-12-13T05:00:20Z

## Next prompt

Inspect the existing frontend Playwright setup and Activity drawer gesture coverage. Reproduce scrolling, composer focus and drawer interactions in simulated portrait and landscape mobile viewports with synthetic fixtures. Fix verified regressions and add focused tests. Keep physical iPhone keyboard and gesture acceptance explicitly pending without real device evidence.

## Recovery

Baseline combined landscape gesture passed. In tests/e2e/mobile-scroll.spec.ts simulate visualViewport.height = 190 at 844x390 after focusing a 12-line draft. Input bottom reached 255.59px. Portrait 390x844 with 490 visible passed. Next constrain transcript padding and textarea to visible height, rebuild then run mobile-scroll. Run tests with PYTHONPATH=backend. Private latency receipts remain outside Git.

## Verified milestones

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Backlog

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Done in ebc2d2f. See docs/phase5-local-planning-benchmark.md for cold and warm results and cache limitations.
4. Done in d404ec3. /history lists up to five distinct recent paths with UTC receipt metadata and no excerpts. Both tests in tests/integration/test_workspace_history.py passed, including cross-session isolation and malformed receipt fallback.
5. Test mobile layout, keyboard and Activity drawer. Mark physical device checks pending until real device evidence exists.
6. Prepare release candidate notes and test evidence for human review.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
