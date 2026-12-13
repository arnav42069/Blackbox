<div align="center">

<img src="assets/blkboxtitle.svg" alt="BlackBox" width="600">

<h1>Your private, local AI security agent.</h1>

<p><strong>Local models. Real tools. Verifiable results.</strong></p>

<p>
BlackBox is an Ollama-powered cybersecurity workbench for authorized security research, defensive assessments and hands-on labs. Run AI-assisted security workflows on your own Linux machine, without a cloud API key.
</p>

[![Platform](https://img.shields.io/badge/Linux-Omarchy%20%2F%20Arch-111827?logo=linux&logoColor=white)](#quick-start)
[![Ollama](https://img.shields.io/badge/AI-Ollama-111827)](https://ollama.com/)
[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![GitHub stars](https://img.shields.io/github/stars/arnav42069/Blackbox?style=flat&color=2DD4BF)](https://github.com/arnav42069/Blackbox/stargazers)

[**Get started**](#quick-start) · [Capabilities](#what-blackbox-can-do) · [Benchmarks](#local-model-benchmark) · [Architecture](#how-it-works) · [Contribute](#contribute)

<img src="assets/blackbox-terminal.gif" alt="BlackBox terminal animation" width="850">

</div>

---

## Why BlackBox?

Most AI chat interfaces stop at generating text. BlackBox connects local language models to actual inspection tools, records what they do, and separates observed evidence from model-generated conclusions.

- **Local-first:** use installed Ollama models; no cloud inference subscription or API key required.
- **Built for real workflows:** inspect authorized services, review web security headers, analyze local files and organize findings.
- **Evidence-driven:** inspect actual tool results, execution arguments, timestamps, errors and denials.
- **Controlled execution:** the backend enforces authorization, tool limits and budgets independently of the LLM.
- **Persistent workspace:** continue a session, review earlier observations and export findings without starting from scratch.

## See it in action

<p align="center">
  <img src="docs/screenshots/blackbox-1440.png" alt="BlackBox desktop interface" width="100%">
</p>

<p align="center"><em>Repository screenshot: chat, session navigation and live activity. The interface is evolving during development.</em></p>

## Quick start

BlackBox is currently developed for Linux, with Omarchy and Arch as the primary targets. You will need Python 3.12+, Node.js, npm, Git and a running [Ollama](https://ollama.com/) instance.

### 1. Install

```bash
git clone https://github.com/arnav42069/Blackbox.git && cd Blackbox && ./scripts/install_omarchy.sh
```

The installer builds the frontend, creates a Python virtual environment, installs dependencies and creates the local BlackBox launcher.

### 2. Prepare a local model

With Ollama installed and running:

```bash
ollama pull qwen3.5:4b
```

This is an example model, not a requirement. Use `ollama list` to see your installed models. If the Ollama server is not already running, start it with `ollama serve` in a separate terminal.

For the full baseline network toolset on Arch:

```bash
sudo pacman -S --needed iputils nmap openssh
```

### 3. Launch BlackBox

```bash
~/.local/bin/blackbox doctor
~/.local/bin/blackbox --model qwen3.5:4b
```

Open the one-use pairing URL printed in your terminal. BlackBox listens on `127.0.0.1:8765` by default. The model runs through your local Ollama installation.

To begin a security assessment, configure and attest the scope for a system you own or are explicitly authorized to test. Approve the applicable hosts, ports, expiry and execution limits before running target tools.

> [!NOTE]
> BlackBox is under active development. Install from source for now; there are no published stable release packages. Other Linux distributions have not been independently validated for this README.

## What BlackBox can do

| Capability | What you get |
| :--- | :--- |
| **Local LLM orchestration** | Choose installed Ollama models and probe tool-calling and vision support. |
| **Network and web inspection** | Authorized port and service inspection, HTTP headers, TLS checks and bounded public-path discovery. |
| **Evidence-aware planning** | Reuse relevant, fresh scan results and resolve service endpoints without unnecessarily repeating completed work. |
| **Goal-based workflows** | Track subtasks, hypotheses, observations and checkpoints; explicitly continue a bounded run when needed. |
| **Visual context** | Paste or attach screenshots for analysis with a compatible installed vision model. |
| **Workspace analysis** | Read and search approved local files and save session artifacts. |
| **Read-only remote access** | Inspect approved SFTP paths using existing SSH profiles and verified host keys. |
| **Live activity** | Review tool arguments, results, durations, errors, policy denials and evidence provenance. |
| **Durable sessions** | Persist conversation history, tool observations and checkpoints locally. |

### Try it with an authorized lab

Once you have configured the appropriate scope, try a focused request:

- “Review the HTTP response headers for my local training application and explain the defensive findings.”
- “Summarize the existing scan evidence and identify what has not been verified.”
- “Analyze this screenshot of my lab and distinguish visible facts from assumptions.”
- “Create a concise assessment summary citing the observed tool results.”

BlackBox is designed to report limitations rather than invent successful actions or findings.

## Local model benchmark

**Can a small local model produce reliable structured plans?**

The repository includes a reproducible nine-case workspace planning benchmark comparing schema-constrained generation against plain JSON generation.

| Model | Schema-constrained | Plain JSON |
| :--- | ---: | ---: |
| qwen3.5:4b | **7/9** | 3/9 |
| xploiter/pentester:latest | 0/9 | 0/9 |

The Qwen schema-constrained arm recorded a median request time of 7.48 seconds in the documented test environment.

These are historical results from a small, fixed planning suite, not an end-to-end penetration-testing success rate, hardware compatibility guarantee or independent benchmark. The test includes correct abstentions as successful outcomes and does not execute tools.

[Read the benchmark methodology, limitations and reproduction command →](docs/phase5-local-planning-benchmark.md)

## How it works

```mermaid
flowchart LR
    U["Browser UI · Preact"] --> A["Local API · FastAPI"]
    A <--> M["Local models · Ollama"]
    A --> P{"Authorization and policy"}
    P -->|Approved| T["Bounded inspection tools"]
    P -->|Denied| D["Visible denial"]
    T --> E[("SQLite · Evidence journal")]
    D --> E
    A <--> E
```

Model requests are treated as proposals, not authorization. A typed backend validates scope and tool arguments, executes allowed operations and records the results. Deterministic planning and evidence reuse reduce unnecessary model calls for supported workflows.

**Stack:** Python · FastAPI · Preact · TypeScript · SQLite · Ollama

## Security and privacy

BlackBox binds to loopback by default. Sessions use local pairing and model inference is handled by Ollama. Target inspection still makes network requests to authorized destinations.

Authorization, expiry, scope, rate limits and execution budgets are enforced outside the model. The application does not expose arbitrary shell execution, credential guessing, remote writes, exploitation or privilege escalation. Backend restarts invalidate active target authorization.

BlackBox is not an operating-system sandbox, and an LLM can still misinterpret evidence. Review results before relying on them. Use the software only on systems you own or have explicit permission to assess.

[Security model](docs/security.md) · [Implemented tools](docs/tools.md) · [Architecture](docs/architecture.md)

## Roadmap

The following are development goals, not claims of shipped functionality:

- [ ] Further simplify onboarding and everyday security workflows.
- [ ] Expand local-model evaluation with reproducible hardware and execution benchmarks.
- [ ] Validate installation across additional Linux distributions.
- [ ] Package and publish versioned releases.
- [ ] Publish real lab walkthroughs and updated interface demonstrations.
- [ ] Establish clear contribution and licensing terms.

Follow [development activity](https://github.com/arnav42069/Blackbox/commits/dev/blackbox-continuous) for work in progress.

## Development

Start the watched frontend and backend development server:

```bash
./scripts/dev.sh
```

After installing the required development and test dependencies, run the application checks from the repository root:

```bash
.venv/bin/python -m pytest -q
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

See the [QA workflow](docs/qa-workflow.md) for isolated test runs and bounded repair procedures. A passing test suite is not proof that every real-world environment is safe or supported.

## Documentation

| Resource | Description |
| :--- | :--- |
| [Architecture](docs/architecture.md) | Backend, frontend, planning and evidence storage |
| [Tool contracts](docs/tools.md) | Supported tools and execution limits |
| [Security boundaries](docs/security.md) | Authorization and privacy design |
| [Goal orchestration](docs/goal-orchestration.md) | Persistent goals and bounded continuation |
| [Local model benchmark](docs/phase5-local-planning-benchmark.md) | Methodology and recorded measurements |
| [CLI management](docs/cli-process-management.md) | Status, restart and troubleshooting |

## Contribute

BlackBox is being developed in public. Bug reports, reproducible model failures, usability feedback and benchmark ideas are welcome.

Open an [issue](https://github.com/arnav42069/Blackbox/issues) with your Linux distribution, model tag, relevant logs and reproducible steps. Remove credentials, private URLs and other sensitive information before sharing diagnostic data.

**License status:** A software license has not yet been published in this repository. Public visibility alone does not grant open-source redistribution or modification rights. Licensing terms are a roadmap item.

---

<div align="center">

<h3>Local control. Real execution. Evidence over assumptions.</h3>

If you want to see capable, private AI security tooling running on local hardware, consider giving BlackBox a star.

[**Star BlackBox on GitHub**](https://github.com/arnav42069/Blackbox) · [Report an issue](https://github.com/arnav42069/Blackbox/issues)

Built by [Arnav Singh](https://github.com/arnav42069).

</div>
