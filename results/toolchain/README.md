# Flagsmith CLI vs MCP on a real read task

A trial task reads the configured value of the enabled fixture flag `xp_toolchain_fixture` three times. Every read must return `build-cache-v2`. The Flagsmith experiment randomized a fresh client to either the official CLI or the official MCP server. The full task time was the primary metric. The rollout used a 100% observed success floor.

| What we measured | CLI, 61 tasks | MCP, 71 tasks |
|---|---:|---:|
| First read including client startup | 584.70 ms | 307.05 ms |
| Mean of the next two reads | 593.03 ms | 289.34 ms |
| All three reads | 1,770.76 ms | 885.74 ms |
| Tasks with three correct answers | 61/61 | 71/71 |

Flagsmith reported **49.98% lower three-read task time** for MCP, with a 95% interval of 48.38% to 51.58% lower. xp shipped `route_mcp` using the same flag. Six follow-up tasks verified the shipped route outside the experiment.

The server was running throughout. CLI invokes a fresh executable per read. MCP starts a fresh session per task and reuses it for its next two reads. This is a comparison of those two configurations on one Windows host. Model tokens and end-to-end model latency were outside the timed trial.

- Self-hosted Flagsmith API 2.295.2
- Official Flagsmith CLI v2.0.0
- Official Flagsmith MCP server 3.4.11, image digest `sha256:cacfb1fd0aa4f1ba302945a607656a7a64a400de88042f02cc21b31abbb529ce`
- [Flagsmith results](flagsmith.md) · [Raw observations](samples.jsonl) · [Six follow-up runs](followup.jsonl) · [Reproduction](../../exp/toolchain/README.md)


A separate local Qwen3.5 9B run followed the shipped flag, requested the read-only tool, and returned the verified flag state through the official MCP server. [Agent output](agent.txt) ? [Assigned route](agent-run.jsonl)
