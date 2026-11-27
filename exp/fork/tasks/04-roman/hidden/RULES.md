# Roman numerals

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `toRoman(n)` and `fromRoman(s)` in `src/roman.mjs`.

Rules:
- `toRoman` takes an integer from 1 to 3999 and returns the standard form using the subtractive pairs IV, IX, XL, XC, CD and CM. Throw a `RangeError` for anything else, including non-integers and non-numbers.
- `fromRoman` accepts upper or lower case and returns the number. It accepts only the standard form: `toRoman(fromRoman(s))` must equal `s.toUpperCase()`. Throw a `SyntaxError` for anything else (for example `IIII`, `VX`, `IC`, `MMMM` or an empty string).
- `fromRoman` throws a `TypeError` if the input is not a string.

Do not change the tests.
