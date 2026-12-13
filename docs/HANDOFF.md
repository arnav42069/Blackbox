# BlackBox continuous development

State: active
Issue: historical-navigation
Consecutive failures: 0
Lease owner: 676e64e9-4acb-4385-be07-9c89ac30814d
Lease expires UTC: 2026-12-13T05:28:30Z

## Next prompt

Add a bounded /history index of recent successful file reads for this session. Show provenance and historical status without excerpts, new tool calls or model requests. Keep exact path recall intact. Test isolation, repeated paths and malformed receipts.

## Recovery

Last tested code ebc2d2f. The paired probe and benchmark unit tests passed (17). No pending edits. Keep private receipts outside Git.

## Verified milestones

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Backlog

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Done in ebc2d2f. See docs/phase5-local-planning-benchmark.md for cold and warm results and cache limitations.
4. Improve historical evidence navigation and freshness labels.
5. Test mobile layout, keyboard and Activity drawer. Mark physical device checks pending until real device evidence exists.
6. Prepare release candidate notes and test evidence for human review.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
