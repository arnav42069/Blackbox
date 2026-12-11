# BlackBox laptop development handoff

Start from `development/phase4-laptop`. This is a development branch. The last independently verified integrated baseline is `87af297` and the desktop production build was `bdcf879`. The regular desktop preview used `d60e485`.

## Included work

- Phases 3 and 4 through `87af297`, including the local-model comparisons, measured context tooling, durable diagnostic receipts, partial completion when the model review cannot be verified, and browser recovery work. Standard `qwen3.5:4b` remains the default at 8192 context tokens.
- `8978d4d` and `de0ce1a` integrate the recovered authorization work and frontend `da81dea`. The muted skull sits before the plus menu and turns red when session consent is active. Consent starts off and requires confirmation. The backend limits it to the fixed read-only `host.diagnostics` adapter after policy validation. Other operations retain their existing rules. Decisions record the tool receipt, source and approval outcome. Disabled consent applies to subsequent dispatches.
- `98d4788`, `5f4fe35`, `f4c5141` and the overlay sizing change add independent scroll regions, a landscape Activity control and viewport synchronization. Earlier commits cover desktop resizing, drag-to-collapse, reopening, terminal-only mode, saved panel preferences, the compact composer, image paste and attachments.
- Launcher commits `064a839`, `e39e407`, `03a2da9`, `3843b51` and `ea46c34` persist browser credential hashes under the selected data directory, consume pairing links only once, deliver fresh pairing directly through the CLI, recover the user bus in SSH and retain a stable desktop profile. `blackbox revoke-browsers` invalidates stored browser credentials and outstanding pairing links.

## Evidence and remaining work

- The previous iPhone run on `87af297` completed three manually approved local tool calls, 13 measured checks and zero HTTP requests. It predates the consent and landscape changes.
- Six focused consent and assessment tests passed on the recovered backend. Exercise the merged build with real inference to verify mid-run opt-out, cancellation, automatic and manual decisions, and fresh-session defaults.
- The launcher pre-integration checks passed 28 unit and lifecycle tests. A disposable OpenSSH server verified terminal delivery from a systemd-managed backend with redirected output. The issued ticket exchanged once and replay was rejected. The staged graphical launcher opened a Chromium dashboard and completed a managed restart. Repeat on the laptop with the target desktop integration.
- A landscape Chromium test swiped the Sessions pane and transcript independently, then failed to open the Activity drawer during the combined gesture sequence. The browser case and last diagnostic edits are preserved on `wip/phase4-landscape-browser-gate`. Verify Live Activity scrolling, preserved scroll positions and no forced scroll during streaming. Native iPhone keyboard, momentum and portrait/landscape transitions still require operator testing.
- The merged candidate has not passed release acceptance. Keep the stable release available and use separate data/config directories for local candidate trials.

## Branches

| Ref | Purpose |
| --- | --- |
| `development/phase4-laptop` | Consolidated working branch |
| `checkpoint/phase4-verified` | Last independently verified integrated baseline |
| `wip/phase4-launcher-auth` | Original staged launcher and browser authentication series |
| `wip/phase4-yolo-ui` | Recovered frontend commit `da81dea` |
| `wip/phase4-landscape-browser-gate` | Latest incomplete browser reproduction |
| `wip/phase4-scroll-original` | Initial independent scrolling implementation |
| `wip/legacy-developer-workspace` | Separate historical developer checkout source and test snapshot. Review before merging. |

## Architecture

The Preact dashboard talks to a loopback FastAPI server. Browser trust uses same-origin checks, an expiring one-use pairing ticket and a revocable bearer credential. The application stores sessions, objectives, execution receipts and event history in SQLite. Tool execution flows through the registered schema and policy checks before approval and dispatch. Live Activity consumes the persisted event stream. Separate preview data and config directories prevent test state from mixing with a stable installation.

## Laptop setup

Use Linux with Git, Python 3.12 or newer, Node.js, npm, Chromium and Ollama. Use a Linux installation or VM if the laptop runs Windows. The automatic desktop window launcher is built for Chromium on Hyprland. Other desktops can open the printed pairing link.

After cloning the private repository, or cloning the transfer bundle, run:

```bash
git switch development/phase4-laptop
ollama pull qwen3.5:4b
curl -fsS http://127.0.0.1:11434/api/version
python -m venv .venv
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m pip install -r requirements.lock
.venv/bin/python -m pip install --no-deps .
.venv/bin/python -I -m blackbox.release_assets
mkdir -p -m 700 "$HOME/.local/share/blackbox-laptop-dev" "$HOME/.config/blackbox-laptop-dev"
.venv/bin/blackbox --no-browser --port 8878 --model qwen3.5:4b \
  --data-dir "$HOME/.local/share/blackbox-laptop-dev" \
  --config-dir "$HOME/.config/blackbox-laptop-dev"
```

Run `ollama serve` in a separate terminal if Ollama is not running as a service. Open the full URL the launcher prints. Get a fresh link without restarting by running:

```bash
.venv/bin/blackbox pair --data-dir "$HOME/.local/share/blackbox-laptop-dev"
```

For phone testing, forward iPhone loopback port 8878 to laptop loopback port 8878 in Termius. Use that newly generated one-use URL in Safari within 120 seconds.

On a fresh Hyprland laptop, the desktop wrapper expects a release directory with its own installed `.venv` and `dashboard` helper. Mount the checkout as the production release only on a fresh machine:

```bash
test ! -e "$HOME/.local/bin/blackbox" && test ! -e "$HOME/.local/opt/blackbox/production"
install -m 755 scripts/desktop/dashboard ./dashboard
mkdir -p "$HOME/.local/bin" "$HOME/.local/opt/blackbox"
ln -s "$PWD" "$HOME/.local/opt/blackbox/production"
install -m 755 scripts/desktop/launcher "$HOME/.local/bin/blackbox"
"$HOME/.local/bin/blackbox"
```

If the first check fails, keep the existing release intact and use the isolated preview commands. The repository carries source, tests and selected documentation. User databases, pairing and browser tokens, model weights, local environments and raw desktop evidence stay outside Git.

## EZ local objectives

The `feature/ez-local-objectives` branch adds an opt-in preference under Settings. The header shows **EZ** while the mode is active. Click it to disable EZ when there is no active run. The default for existing configurations is off.

From the composer, try `Read workspace note.txt and verify it contains "ready".` Put the fixture in the selected app data directory's `workspace` folder. EZ requires the exact file and literal. It records process or workspace evidence in Live Activity and reports an absent literal as failed even when the file read succeeds. A conversational response has status **Answered**. It cannot dispatch tools.

EZ also handles fixed local diagnostics and the existing multi-step local assessment. The controller selects pending checks from persisted task state. It honors manual approval and any explicit session consent for fixed diagnostics. After an interruption, send `Resume local assessment` to continue from saved receipts. The workspace planner can retry a rejected Ollama format using plain JSON, with the same schema, workspace and exact-plan approval checks.

EZ does not reuse cross-session target authorization or execute network actions from chat. Keep using the explicit advanced workflow for authorized targets. Turn EZ off for image analysis. The branch has not been deployed or merged into the migration bundle.

## Integrated EZ preview

The development branch now includes the EZ local workflow and the Settings repair. Probe capabilities reports the selected model, distinguishes Ollama metadata from verification, and keeps a measured result if refreshing the model list fails. Check SSH profiles reports an empty result or an error inside Settings. It reads configured profile metadata without connecting to a remote host.

The desktop development installer uses the existing isolated preview directories on port 8877. To pair that preview on the desktop or through a Termius local forward to the same port, run `blackbox-edge-preview pair`. The command prints a new 120-second link without restarting the backend. On the laptop, use the portable `blackbox pair` command above.

EZ may recognize a destination matching an exact, valid authorization entry in the current session. This is advisory. It does not copy scope between sessions or dispatch a network action. Continue to use the explicit approved observation workflow for defensive network checks.

## Production promotion and rollback

The release switcher expects an installed candidate under `~/.local/opt/blackbox/releases/<first-seven-sha>` with `.venv`, `dashboard`, and a `REVISION` file containing the full Git SHA. The installed package must report the same revision. Use the independently verified runtime commit from the deployment receipt. A later documentation-only commit on the development branch does not change the staged executable.

After release sign-off, run `python scripts/desktop/switch_release.py FULL_CANDIDATE_SHA` on the desktop. The script checks the canonical backend and candidate, snapshots the database and config, then verifies the new backend before swapping the standard launcher. Run `blackbox` to open its dashboard, or `blackbox pair` over SSH for a fresh link.

To roll back, run the same script with the full previous release SHA. The switch copies data into a backup and runs against the same live data directory in both directions. A downgrade to a release that predates EZ archives the saved config and drops only the unsupported EZ key so the prior backend can start. Keep the previous installed release and the private switch snapshot until the new release has passed desktop and mobile acceptance. Never copy an older database onto a live instance.

Release acceptance still requires physical iPhone Safari observation for landscape pane scrolling, keyboard positioning, rotation, and composer placement. EZ operates on local diagnostics and explicit workspace reads. It does not transfer session authorization, dispatch network actions, or infer a grant from target text. Unsupported objectives or missing evidence must stay incomplete. Further work includes testing fallback models on unseen local objectives and expanding safe interruption coverage without weakening the existing evidence gates.

## Phase 5 local execution

The private repository is `https://github.com/arnav42069/BlackBox-Dev`, branch `development/phase4-laptop`. The desktop preview on 8877 serves the Phase 5 runtime from `e5afca9`.

- Ollama requests clamp the configured context against the discovered model ceiling when it is available. Settings reports the distinction and accepts an optional output token cap.
- The local workspace planner validates structured responses before review and can try plain JSON if Ollama rejects the requested format. The exact plan still requires existing approval.
- Use **Resume workspace reads** after interrupting an EZ multi-file read. The controller retains same-session execution receipts and skips successful steps. Retained reads describe the time of their original observation.
- The repeatable two-format benchmark is documented in `docs/phase5-local-planning-benchmark.md`. Executable local read completion was verified separately through a browser and backend restart.
- Pending work includes selective cross-objective context retrieval, adaptive local planning across more fixtures, and GPU/RAM benchmarks that record measured peak usage. EZ does not grant network permission or transfer authorization between sessions.
