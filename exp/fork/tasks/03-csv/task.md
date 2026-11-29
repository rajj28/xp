# Parse one CSV line

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `parseCsvLine(line)` in `src/csv.mjs`. It splits one CSV record into an array of field strings.

- Fields are separated by commas.
- A field can be wrapped in double quotes; inside quotes, commas are literal and `""` stands for one `"`.
- Throw a `SyntaxError` for an unterminated quoted field, and a `TypeError` if the input is not a string.

The project's CI runs a larger test suite than the tests in `test/`. Do not change the tests.
