# BlackBox Phase 5 handoff

Start from GitHub `main`. The last browser-verified runtime is `e5afca9`, currently staged on the desktop development preview at port 8877. Production at port 8765 remains on `bdcf879`.

## Resume on the laptop

Use Linux with Python 3.12 or newer, Git, Node.js, npm, Chromium, and local Ollama. Run `ollama serve` in a separate terminal if the local Ollama service is stopped.

```bash
git clone -b main https://github.com/arnav42069/Blackbox.git
cd Blackbox
ollama pull qwen3.5:4b
python -m venv .venv
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m pip install -r requirements.lock
.venv/bin/python -m pip install --no-deps .
.venv/bin/python -I -m blackbox.release_assets
mkdir -p -m 700 "$HOME/.local/share/blackbox-laptop-dev" "$HOME/.config/blackbox-laptop-dev"
.venv/bin/blackbox --no-browser --port 8877 --model qwen3.5:4b \
  --data-dir "$HOME/.local/share/blackbox-laptop-dev" \
  --config-dir "$HOME/.config/blackbox-laptop-dev"
```

Open the one-use URL printed in the terminal. For a fresh URL without restarting, use:

```bash
.venv/bin/blackbox pair --data-dir "$HOME/.local/share/blackbox-laptop-dev"
```

Use a distinct checkout and data/config directories if a stable installation is already present. The Git repository contains source and fixtures. Browser credentials, databases, pairing URLs, Ollama weights, local environments, and private benchmark receipts must stay outside Git.

## Verified changes

| Commit | Change |
| --- | --- |
| `413d643` | Persistent EZ mode for local reads and fixed diagnostics |
| `de0ce1a`, `8978d4d` | Skull toggle and audited session consent for fixed read-only host diagnostics |
| `307535b` | Model-specific context ceiling, shared inference settings, and optional output token limit |
| `4b68f52` | Bounded structured workspace proposals and plain JSON fallback before exact-plan approval |
| `c6e0bf4` | Frozen nine-case local planning benchmark |
| `e5afca9` | Resumable EZ workspace reads using durable, same-session receipts |

144 focused tests passed on the staged runtime. In installed Chromium, an explicitly approved two-file workspace objective survived backend restart. The first receipt was retained, the second operation required fresh approval, and neither successful read was duplicated. The skull appeared before the plus menu and consent was off by default. The benchmark separately measured real Ollama planning. Standard Qwen produced 7/9 exact plans or abstentions with constrained generation and 3/9 with plain JSON. The tested completion-only model scored 0/9 in both formats. Its invalid proposals were rejected.

## Continue development

1. Add fresh local fixtures for compact plan proposals and compare exactness, prompt tokens, latency, and measured peak RAM and VRAM.
2. Extend selective retrieval of session-local observations. Keep prior evidence clearly historical, preserve provenance, and require fresh execution for current-state claims.
3. Check long-context and malformed-response recovery across additional installed models. Preserve approval on each exact workspace plan revision.
4. Re-run physical iPhone landscape scrolling and native keyboard acceptance. The combined Activity drawer gesture test remains open.
5. Use isolated worktrees and publish tested milestones. Keep development deployments separate from production and capture before-and-after receipts in the overseer ledger.

To reproduce the focused benchmark and understand its score, see [the benchmark guide](docs/phase5-local-planning-benchmark.md). To recover the development and release architecture, see [the development handoff](DEVELOPMENT_HANDOFF.md).

EZ uses already-approved local adapters. The skull grants consent only to fixed read-only local host diagnostics after backend validation. EZ does not transfer scope across sessions or approve network actions.
