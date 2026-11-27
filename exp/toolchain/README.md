# Test an agent's Flagsmith tool policy

Compare the official Flagsmith CLI with the official Flagsmith MCP server against an enabled fixture flag in a self-hosted environment. Each task reads and checks the same configured value three times. xp records the first read, the average of the next two reads, and the time for the whole task. Flagsmith chooses the arm and computes the result. xp only auto-ships a winning treatment when its measured success is 100%.

1. Connect xp to your self-hosted Flagsmith and install the [official CLI](https://github.com/Flagsmith/flagsmith-cli/releases/tag/v2.0.0). If it is outside PATH, set `XP_TOOLCHAIN_CLI` to its path.
2. Start the [official MCP server](https://github.com/Flagsmith/flagsmith/blob/main/docs/docs/deployment-self-hosting/mcp-server.md) against that same instance. Set `XP_TOOLCHAIN_MCP_URL` if it differs from `http://127.0.0.1:18607/mcp`. This recipe uses the project key from the local xp connection for both tools.
3. Create an enabled string-valued fixture in that environment. For the defaults, use `flagsmith feature create xp_toolchain_fixture --enabled --value build-cache-v2` after binding the CLI to the instance.

```sh
node exp/toolchain/read.mjs cli xp_toolchain_fixture build-cache-v2
node exp/toolchain/read.mjs mcp xp_toolchain_fixture build-cache-v2
node exp/toolchain/demo.mjs
```

Each CLI read starts the executable. MCP opens a fresh client session for the first read and reuses it for the next two. The first read includes those respective startup costs. The Flagsmith server is already running. The timed output checks the configured state, rather than an SDK identity evaluation. The recipe measures tool calls and correctness. It does not measure model tokens.


## Route a real local agent after rollout

With Ollama running a tool-capable local model (the recorded run used `qwen3.5:9b`), pass the experiment flag printed by the recipe:

```sh
node bin/xp.mjs run <experiment-flag> --verbose -- node exp/toolchain/agent.mjs '{{route|cli}}'
```

The agent receives one read-only tool. xp uses the shipped flag to choose its implementation, and the program verifies that the agent's final answer matches the actual tool result. The model runs separately from the timed comparison.
