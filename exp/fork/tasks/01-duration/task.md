# Parse a duration

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `parseDuration(input)` in `src/duration.mjs`. It turns strings like `"1h 30m"` into a whole number of seconds.

- Units: `d` (86400 s), `h` (3600 s), `m` (60 s), `s` (1 s). A bare number means seconds.
- Decimals are allowed (`"1.5h"` is 5400); round the total to the nearest second.
- Throw a `RangeError` for an empty string or an unknown unit, and a `TypeError` if the input is not a string.

The project's CI runs a larger test suite than the tests in `test/`. Do not change the tests.
