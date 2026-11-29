# Word wrap

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `wrap(text, width)` in `src/wrap.mjs`. It returns the text with lines joined by `\n`, each at most `width` characters long.

Rules:
- Words are separated by one or more spaces. Lines break only between words; a line never starts or ends with a space; words on one line are joined by a single space. Put as many words on each line as fit.
- A word longer than `width` is split into pieces of exactly `width` characters (the last piece may be shorter). Each piece is then treated as a separate word.
- Existing `\n` characters are kept: each input line is wrapped on its own, and an empty (or all-space) input line stays an empty line.
- Throw a `RangeError` if `width` is not an integer of at least 1. Throw a `TypeError` if `text` is not a string.

Do not change the tests.
