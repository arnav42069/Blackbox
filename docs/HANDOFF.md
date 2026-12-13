# BlackBox continuous development

State: active
Issue: local-inference-latency
Consecutive failures: 0
Lease owner: 676e64e9-4acb-4385-be07-9c89ac30814d
Lease expires UTC: 2026-12-13T05:28:30Z

## Next prompt

Profile local workspace planner latency using synthetic text only. Inspect scripts/qa_planner_recovery.py and scripts/qa_local_planning.py. Separate cold load, prompt processing and generation timing using available provider metrics. Add deterministic tests for missing metrics, timeouts and complete responses. Compare warm and cold calls if local Ollama is available, without dispatching actions. Preserve approval and avoid production setting changes.

## Recovery

Latency probe added in scripts/qa_planner_latency.py with tests/unit/test_planner_latency.py. 17 unit tests passed. Next run python -m scripts.qa_planner_latency qwen2.5:0.5b on idle local Ollama. Record results and limits. Run python -m pytest with PYTHONPATH=backend in the project environment. Keep private receipts outside Git.

## Verified milestones

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Backlog

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Profile local inference latency and test context reliability with reproducible synthetic inputs.
4. Improve historical evidence navigation and freshness labels.
5. Test mobile layout, keyboard and Activity drawer. Mark physical device checks pending until real device evidence exists.
6. Prepare release candidate notes and test evidence for human review.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
