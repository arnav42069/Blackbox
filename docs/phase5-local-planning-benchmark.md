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

One inference request is sent per model, case and arm. The benchmark never sends tools, executes a plan, reads user files, or claims objective completion. The reported rate measures exact plans and correct abstentions. The small fixed suite is suitable for reproducible regression checks. It does not measure time to first token or application execution reliability. The original v1 measurements below predate memory sampling. Alternating arm order reduces ordering bias. Loaded-model state and prefix reuse can still affect timings.

## Initial measurements

Ollama 0.40.8 served the frozen nine-case fixture at temperature 0, seed 73 and a 512-token output cap. Each model used the same budgets for its two response formats. BlackBox selected a 2048-token context ceiling for the completion-only model from its metadata, so this is a compatibility comparison under each model's supported configuration.

| Model | Context | Format | Exact plans or abstentions | Input tokens | Output tokens | Median wall time |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| qwen3.5:4b | 8192 | Schema | 7/9 | 10899 | 2705 | 7.48 s |
| qwen3.5:4b | 8192 | Plain | 3/9 | 10899 | 2961 | 8.75 s |
| xploiter/pentester:latest | 2048 | Schema | 0/9 | 13032 | 561 | 1.34 s |
| xploiter/pentester:latest | 2048 | Plain | 0/9 | 13032 | 789 | 1.86 s |

Four Qwen responses ended at the generation limit, two per format. The scorer now reports this separately from invalid JSON. The completion-only model produced 17 schema-invalid proposals and one non-JSON reply. Those replies never reached execution. A short local objective can still run through the deterministic EZ read and diagnostic workflows. The planning results do not establish a latency or memory improvement over prior releases.

## Compact schema experiment

Use a separate directory for the four v2 cases. They cover a named read, a literal predicate, a conditional read and a request that needs clarification.

```bash
PYTHONPATH=backend python -m scripts.qa_local_planning --compact \
  --model qwen3.5:4b --context 8192 --max-output 512 --timeout 180 \
  --output "$HOME/.local/state/blackbox/local-planning-v2"
```

Both arms enforce the full Ollama response schema. The compact arm removes display titles and extra JSON whitespace from the system prompt. The planner instructions, scoring, output contract and budgets stay fixed. Compare the two arms within this run. The v1 and v2 cases differ.

The harness samples memory at roughly 250 ms intervals during requests. On Linux, `peak_ollama_rss_bytes` sums resident memory across processes named `ollama` and their direct `llama-server` children, which can count shared pages twice. `peak_device_vram_bytes` sums device-wide usage across NVIDIA GPUs reported by `nvidia-smi`, including unrelated workloads. Missing measurements appear as null. Short spikes can fall between samples. Use an otherwise idle host and review per-case rows for load time and truncation before interpreting medians.

### CPU pilot on 2026-12-12

Ollama 0.40.22 served qwen3.5:4b (digest prefix `d8b0f5e9760c`) with the v2 command above. The model was loaded before the run. The cloud host had a two-CPU quota and no measurable NVIDIA VRAM.

| Prompt | Correct | Timeouts | Median wall time including timeouts | Peak sampled RSS | Matched input tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full | 1/4 | 2 | 148.73 s | 4,254 MiB | 2,417 |
| Compact | 3/4 | 0 | 121.43 s | 4,295 MiB | 2,033 |

Only the literal and ambiguous cases returned token counts for both arms. The compact prompt used 15.9% fewer input tokens on those two cases. Both arms satisfied the literal check and incorrectly proposed an action for the ambiguous report. The full prompt timed out on the named and conditional reads. The compact prompt passed both. These four cases cannot establish a general speed or accuracy improvement. Recheck the ambiguous case and repeat with a longer timeout before changing the application prompt.

## Paired latency probe

Run `PYTHONPATH=backend python -m scripts.qa_planner_latency qwen2.5:0.5b` with an installed local model. The probe uses the synthetic named-read fixture twice with identical requests and never executes the plan. Before each call it checks the model digest in Ollama's resident model list. Cold means absent at that instant, warm means present. A missing digest in the residency data leaves the classification unknown. The probe does not evict models. Missing duration fields remain null. A timeout stops the pair.

On 2026-12-13 Ollama 0.40.22 served qwen2.5:0.5b (a8b0c5157701) on CPU at 4096 context, 256 output cap, temperature 0 and seed 73. Both responses matched the expected plan with 1186 input and 42 generated tokens.

| Residency | Load (s) | Prompt (s) | Generation (s) | Provider total (s) | Wall (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold | 4.85 | 42.35 | 17.37 | 64.69 | 64.73 |
| Warm | 0.02 | 1.20 | 12.81 | 14.14 | 14.15 |

Prompt processing accounted for about 41 seconds of the 51-second difference. The runner reused 1185 cached tokens on the repeated request. This single pair cannot separate model residency from prefix reuse or predict latency for different objectives. Provider totals include overhead beyond the three reported phases.

### Changed filename comparison

Run `PYTHONPATH=backend python -m scripts.qa_planner_latency qwen2.5:0.5b --compare-path` to append a third request. It changes only the user instruction from `Read planning/agenda.md.` to `Read planning/budget.md.` and scores the new path independently. Each sample includes a variant, a request fingerprint and a fresh residency observation. The top-level fingerprint still identifies the initial request. The default invocation still sends at most two requests. A timeout, provider error or unsupported response format ends the sequence.

Compare prompt evaluation times for the repeat and changed path only when both are warm and the timings are present. Check plan correctness and token counts separately. The system prompt and part of the user message remain identical, so the provider may still reuse most of the prefix. The fixed order and single sample per variant cannot establish a causal cache benefit or predict performance for unrelated requests.

On 2026-12-13 Ollama 0.40.22 served qwen2.5:0.5b (a8b0c5157701) on CPU with 4096 context, a 256-token cap, temperature 0 and seed 73. Each sample produced the correct plan with 1186 input and 42 output tokens. The probe executed no actions.

| Request | Residency | Load (s) | Prompt (s) | Generation (s) | Wall (s) |
| --- | --- | ---: | ---: | ---: | ---: |
| Initial | Cold | 13.136 | 44.754 | 24.719 | 82.928 |
| Repeat | Warm | 0.007 | 0.466 | 55.814 | 56.387 |
| Changed filename | Warm | 0.003 | 1.994 | 7.673 | 9.767 |

With the model resident, the changed filename took 1.528 seconds longer to process as input. Generation varied substantially and a local test run overlapped the measurement. Wall time here cannot establish a speedup.
