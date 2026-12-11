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
