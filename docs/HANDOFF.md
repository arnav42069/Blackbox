# BlackBox continuous development

State: active
Issue: lifecycle-startup-variance
Consecutive failures: 0
Lease owner: 7a84fbe0-4287-4ec5-81f1-df77dd5fffef
Lease expires UTC: 2026-12-13T05:20:02Z

## Next prompt

Recheck all 26 tests in tests/integration/test_cli_lifecycle.py on 557b793 with a fresh build, private temporary HOME and TMPDIR, absolute checkout backend PYTHONPATH and no concurrent workloads. Record pytest durations and investigate any fixture startup timeout using sanitized evidence. Do not relax assertions or change process identity checks. Update docs/phase5-release-review.md. If clean, complete the release review and pause for physical iPhone and human acceptance. Do not work on offensive tooling or publish a release.

## Recovery

Latest tested code 557b793. Smoke verification passed on wheels from 912ab9b and 557b793. Scoped pairing smoke fix and workspace filename corrections in f871cba passed 75 focused tests. Initial CLI lifecycle result 25/26 with a reproducible queued-stop timeout. After the lock wait fix the queued stop passed, but two fixtures missed the eight-second startup deadline. Both passed in an isolated repeat. Exact commands and evidence in docs/phase5-release-review.md. No pending code edits.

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
6. Candidate notes and focused evidence prepared in docs/phase5-release-review.md. Recheck intermittent startup timeouts before human review. Physical acceptance and seven historical planning failures remain open.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
