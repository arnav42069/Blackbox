# Phase 5 workspace planner recovery

## Goal and boundaries

A read-only workspace objective must reach the operator intact or stop before approval. The model may propose a plan. Only the operator may authorize the exact stored revision. This phase covers initial planning and replanning. It leaves execution adapters, conversation history and production settings unchanged.

## Execution plan

1. Reproduce over-budget input and complete-looking truncated replies with deterministic fixtures. Cover a small model context, Unicode, a long objective, fallback after schema rejection, and retry after a malformed envelope.
2. Before each attempt, check the model-specific context ceiling. Reserve output and message overhead. Remove only the optional examples when necessary. Preserve all mandatory instructions, user text, outcomes and validation feedback. Stop with an actionable error if they still cannot fit.
3. Validate termination metadata before parsing JSON. Reject incomplete generations and unexpected roles. Keep one shared attempt budget for decoding, constraints and format fallback. Never include raw malformed output in a retry.
4. Exercise the API with an actual stored revision. Verify failed recovery preserves the prior revision and successful recovery invalidates stale approval. Confirm no file action runs during planning.
5. Compare two local Ollama models using synthetic workspace text. Record the model versions, context settings, outcomes and limitations. Treat model quality separately from validation correctness.
6. Run the backend unit and integration suites and the frontend build. Compare any failures against the existing baseline. Keep private logs outside Git.

## Acceptance and rollback

A fitting request retains all required text. An oversized request makes no further inference call. Rejected responses create no new revision or action. A replaced revision cannot execute with the previous approval. Review failures against the baseline before merging. Revert the phase commit to roll back. No data migration is required.

## Budget and compatibility

The planner estimates input cost as one unit per UTF-8 byte plus 32 units per message. It reserves the smallest of 512 units, one fifth of the effective context, and the configured generation limit when present. This is a conservative admission estimate. It can reject text that a particular tokenizer would fit. It cannot guarantee the provider's tokenization, template overhead or completion length. A JSON schema sent as an Ollama format parameter is separate from the text budget. A plain JSON fallback includes the schema in the text and must pass the check again.

For providers that omit termination or role metadata, the decoder retains compatibility with the existing minimal message envelope. Explicit completion flags must be true, supplied finish reasons must be stop or null, and supplied roles must be assistant. A failed repair leaves the most recent stored plan intact.

## Reproduction

From the worktree with dependencies installed, build the dashboard before running the CLI integration tests.

```bash
make build
npm --prefix frontend test
PYTHONPATH=backend python -m pytest tests/integration/test_workspace_structured_proposals.py -q
PYTHONPATH=backend python -m pytest tests/unit tests/integration -q
PYTHONPATH=backend python -m scripts.qa_planner_recovery qwen2.5:0.5b qwen3.5:4b
```

The last command needs local Ollama and both listed models. Each probe simulates one interrupted response before one real repair call with a 4,096-token context and a 256-token generation cap. The repeated prose exercises the input budget while keeping the requested path unambiguous. This probe tests recovery under a conservative context estimate. It does not measure maximum model context or general task accuracy.

## Results on 2026-12-12

Eight new regression cases failed before the fix. All 31 focused tests passed after implementation, including two additional cases for fallback overflow and bounded replan recovery. The dashboard built and all 14 frontend tests passed. Backend unit and integration tests recorded 665 passes, 4 skips and 10 failures. The failure list matched the previous checkout at 77b1446 exactly. The open failures cover EZ resume, local assessment and consent, and seven planning tests.

| Local model | Digest prefix | Repair result | Elapsed |
| --- | --- | --- | ---: |
| qwen2.5:0.5b | a8b0c5157701 | Schema validation rejected the response | 13.44 s |
| qwen3.5:4b | d8b0f5e9760c | Exact read of note.txt ready for review | 117.88 s |

Neither probe executed a file action. The larger model reported 720 prompt tokens and 84 generated tokens. Each model received one real request, so timing includes loading and may reflect other work on the CPU. Preserve manual review and repeat with varied objectives before making model recommendations.
