# Four workers for the existing xp test suite

The demo uses `xp connect` to select a real self-hosted Flagsmith project and environment and generate the CircleCI step. The experiment wraps the existing Node test command with the same `--test-concurrency` setting the team can pass directly.

| Variant | Measured runs | Mean command time | Successful runs |
|---|---:|---:|---:|
| One worker | 60 | 2,294.97 ms | 60/60 |
| Four workers | 70 | 1,287.43 ms | 70/70 |

Flagsmith measured **43.90% lower command time** with four workers (95% interval from 43.35% to 44.46% lower). The success guardrail passed. After rollout the following run received `workers_4`, outside the experiment, and the terminal showed 66 passing tests. These runs were recorded on a local Windows machine.

[Flagsmith result](flagsmith.md) | [First sample](first.jsonl) | [Trial log](trial.jsonl) | [Post-rollout assignment](followup.jsonl)

The first sample and the trial log contain 131 rows in total. One trial ran control after a Flagsmith timeout and is marked `failOpen`. It contributed no measurement to Flagsmith.
