# Decisions

Newest last. One line each: date, decision, reason.

- 2026-11-24: Build xp by merging idea #1 (experiments on build and dev commands) with idea #2 (experiments on what AI coding agents see). Reason: the user said go; it fits Track 3 best (a developer tool on self-hosted Flagsmith that others can reuse).
- 2026-11-24: Pre-register the KEEP/KILL rule in SPEC.md before collecting any data. Reason: xp has to beat "Hyperfine plus remote config" on evidence, not on claims.
- 2026-11-24: Free NVIDIA-hosted models write the code through Hermes, one git worktree per agent. Reason: saves Claude tokens. Local models were blocked: the Ollama install was denied, and the GPU has only 6 GB of VRAM.
- 2026-11-24: Agents never receive Flagsmith credentials; only the planner runs steps against the real server. Reason: protect the keys, and agents can hallucinate actions.
- 2026-11-24: After the first swarm, every task is small (one function or one fix, at most 2 files) and tests are the acceptance check. Fixers may edit a test only when a finding points at it. Reason: the user's instruction; agents hallucinate.
- 2026-11-24: Every change is reviewed by a different model than the one that wrote it (the CodeRabbit CLI when available). Reason: a model reviewing its own work repeats its own mistakes.
- 2026-11-24: Flagsmith needs at least 50 identities per arm for inference, so K2 uses at least 50 agent runs per arm or reports "collecting data". Reason: this is a verified server constant.
