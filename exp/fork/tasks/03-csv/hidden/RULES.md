# Parse a CSV line

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `parseCsvLine(line)` in `src/csv.mjs`. It returns the fields of one CSV record as an array of strings.

Rules:
- Fields are separated by commas. An empty line is one empty field (`[""]`); a trailing comma adds a final empty field.
- A field is quoted only if its first character is a double quote. Inside a quoted field, commas and newlines are literal and `""` stands for one `"`.
- After a closing quote, spaces before the next comma (or the end) are ignored. Any other character there is an error.
- In an unquoted field every character is literal, including spaces and double quotes (`a"b` is `a"b`). Whitespace is never trimmed from unquoted fields.
- Throw a `SyntaxError` for an unterminated quoted field or an invalid character after a closing quote.
- Throw a `TypeError` if the input is not a string.

Do not change the tests.
