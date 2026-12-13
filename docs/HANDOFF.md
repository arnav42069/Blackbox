# BlackBox continuous development

State: active
Issue: ez-resume-diagnosis
Consecutive failures: 0
Lease owner: 149e54c4-c823-4eef-8934-48d44923dd29
Lease expires UTC: 2026-12-13T04:58:20Z

## Next prompt

The isolated workspace resume test passed. The host assessment test timed out waiting for approval two because GPU utilities are missing. Use a synthetic successful command runner only in the three receipt lifecycle tests. Add a missing-check partial result test. Preserve production checks and rerun affected tests.

## Recovery

Last verified commit 51c80b2. No pending edits. Run python -m pytest with PYTHONPATH=backend in the project environment. Keep private receipts outside Git.

## Verified milestones

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Backlog

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Diagnose EZ read resume failures using isolated file fixtures. Separate environment failures from application defects.
3. Profile local inference latency and test context reliability with reproducible synthetic inputs.
4. Improve historical evidence navigation and freshness labels.
5. Test mobile layout, keyboard and Activity drawer. Mark physical device checks pending until real device evidence exists.
6. Prepare release candidate notes and test evidence for human review.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
