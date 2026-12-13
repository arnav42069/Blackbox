# BlackBox continuous development

State: active
Issue: release-lifecycle-verification
Consecutive failures: 0
Lease owner: 44919e07-a2ce-4bdb-ad50-49883b770a24
Lease expires UTC: 2026-12-13T05:10:20Z

## Next prompt

Verify candidate startup and restart handling with the isolated tests/integration/test_cli_lifecycle.py suite. Build the frontend first. Ensure subprocesses resolve the candidate backend and its assets using the absolute checkout backend on PYTHONPATH. Verify disposable test directories only. Review any failures against baseline and record commands and results in docs/phase5-release-review.md. Do not merge, publish a release, or claim physical iPhone acceptance.

## Recovery

Verified f871cba. CLI smoke passed on an isolated wheel built from 912ab9b using the scoped pairing command. Both review findings fixed, 75 focused tests passed. Initial lifecycle run passed 25 of 26. Concurrent stop during restart exceeded a five-second controller lock wait again on isolated replay. In backend/blackbox/cli.py allow 30 seconds only for the queued stop, preserve owner verification and rerun all 26 lifecycle tests before committing that edit.

Last verified code 912ab9b. Build and release assets passed. All 17 Playwright checks for mobile-scroll, mobile-terminal and workspace-panels passed. Counts and exact commands for frontend and Python verification are in docs/phase5-release-review.md. Full integration suite has not been rerun. No pending code edits.

## Verified milestones

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Backlog

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Done in ebc2d2f. See docs/phase5-local-planning-benchmark.md for cold and warm results and cache limitations.
4. Done in d404ec3. /history lists up to five distinct recent paths with UTC receipt metadata and no excerpts. Both tests in tests/integration/test_workspace_history.py passed, including cross-session isolation and malformed receipt fallback.
5. Simulated keyboard, landscape and Activity regression checks passed in 912ab9b. Physical iPhone acceptance remains pending.
6. Candidate notes and focused evidence prepared in docs/phase5-release-review.md. Complete isolated CLI lifecycle validation before human review. Physical acceptance and seven historical planning failures remain open.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
