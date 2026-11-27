# UX agent notes

- Added `init --vars`, `run --repeat` and `--jobs`, `results --wait`, and the `ab` pipeline with optional shipping.
- Repeated runs redirect child output in a subprocess to keep the existing runner and metric capture. Batches run file overlays exclusively, and dry runs preview one assignment.
- Updated CLI help, SPEC §4.7, and the README Use section. Added 16 behavioral tests.
- `npm test` passed with `ℹ pass 174` and `ℹ fail 0`.
- Live Flagsmith refresh and rollout remain unverified because this environment cannot reach a real Flagsmith instance.
- `xp ab` tops up eligible arm counts within `--max-runs`, with updated help, SPEC §4.7, and CLI tests.
- `npm test` passed with `ℹ pass 178` and `ℹ fail 0`.
- Live Flagsmith inference after a top-up remains unverified.
- `results` and `ab` use one primary metric and show all metric tables in experiment order. Added 10 tests with simulated data and preserved the existing assertions.
- Blocked: `npm test` reported `ℹ pass 0` and `ℹ fail 20` because test workers hit `Error: spawn EPERM`. The single-process full run reported `ℹ pass 156` and `ℹ fail 32`.
- The single-process formatter and relevant CLI tests reported `ℹ pass 6` and `ℹ pass 21`, both with `ℹ fail 0`. Live Flagsmith remains unverified.
