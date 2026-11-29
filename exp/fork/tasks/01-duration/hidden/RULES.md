# Parse a duration

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `parseDuration(input)` in `src/duration.mjs`. It returns the total number of seconds as an integer.

Rules:
- Units are `d` (86400 s), `h` (3600 s), `m` (60 s) and `s` (1 s). Units are case-insensitive.
- A bare number means seconds: `"90"` is 90.
- A number is written directly before its unit. Numbers may have a decimal part: `"1.5h"` is 5400. Round the total to the nearest integer second (`Math.round`).
- Parts may be separated by spaces (`"1h 30m"`); leading and trailing whitespace is ignored.
- Units must appear in the order d, h, m, s and each at most once.
- Throw a `RangeError` for an empty or blank string, negative numbers, unknown units, units out of order or repeated, and a number without a unit after other parts (`"1h30"`).
- Throw a `TypeError` if the input is not a string.

Do not change the tests.
