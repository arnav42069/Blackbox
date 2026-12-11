# Local workspace planning benchmark

The benchmark compares Ollama schema-constrained generation and plain JSON generation on the same frozen workspace objectives. Both arms use the application planner instructions and schema. Each response is checked against the application task schema, the harness's constraint preservation, and independently authored expected actions. Task IDs can vary. Paths, dependencies, conditions and required predicates must match.

Run from the repository root with the existing Python environment. Hold the host's Ollama benchmark lock if one is configured, and choose exact tags from the installed catalog.

```bash
PYTHONPATH=backend python -m scripts.qa_local_planning \
  --model qwen3.5:4b --context 8192 --max-output 512 \
  --output "$HOME/.local/state/blackbox/local-planning-v1"
```

Repeat `--model` to compare installed models. Repeat `--case` to run a frozen subset. Avoid comparing a full run to a subset. A fresh output directory is required if the model digests, Ollama version, fixture, prompt, options, or benchmark script change. An identical invocation resumes completed records. If inference was interrupted between sending a request and writing its result, keep those records and start any repeat in a new directory.

- `manifest.json` records provenance and request budgets.
- The numbered rows record per-case results, elapsed request time and available provider metrics.
- `summary.json` reports plans and abstentions scored as correct, failure categories, median wall time, and token counts. The provider-token sample count indicates how many requests returned usage statistics.

One inference request is sent per model, case and arm. The benchmark never sends tools, executes a plan, reads user files, or claims objective completion. The reported rate measures exact plans and correct abstentions. The small fixed suite is suitable for reproducible regression checks. It measures neither time to first token, device memory nor application execution reliability. Alternating arm order reduces ordering bias. Loaded-model state and prefix reuse can still affect timings.

## Initial measurements

Ollama 0.40.8 served the frozen nine-case fixture at temperature 0, seed 73 and a 512-token output cap. Each model used the same budgets for its two response formats. BlackBox selected a 2048-token context ceiling for the completion-only model from its metadata, so this is a compatibility comparison under each model's supported configuration.

| Model | Context | Format | Exact plans or abstentions | Input tokens | Output tokens | Median wall time |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| qwen3.5:4b | 8192 | Schema | 7/9 | 10899 | 2705 | 7.48 s |
| qwen3.5:4b | 8192 | Plain | 3/9 | 10899 | 2961 | 8.75 s |
| xploiter/pentester:latest | 2048 | Schema | 0/9 | 13032 | 561 | 1.34 s |
| xploiter/pentester:latest | 2048 | Plain | 0/9 | 13032 | 789 | 1.86 s |

Four Qwen responses ended at the generation limit, two per format. The scorer now reports this separately from invalid JSON. The completion-only model produced 17 schema-invalid proposals and one non-JSON reply. Those replies never reached execution. A short local objective can still run through the deterministic EZ read and diagnostic workflows. The planning results do not establish a latency or memory improvement over prior releases.
