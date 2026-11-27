# Slugify

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `slugify(text, maxLength = 60)` in `src/slug.mjs`.

Rules, applied in this order:
1. Remove diacritics (`é` becomes `e`, `ñ` becomes `n`) and lowercase the text.
2. Remove apostrophes (`'` and `’`) without leaving a separator: `don't` becomes `dont`.
3. `&` becomes the word `and`: `Rock & Roll` becomes `rock-and-roll`, `AT&T` becomes `at-and-t`.
4. Every run of characters other than `a-z` and `0-9` becomes a single `-`. Remove leading and trailing `-`.
5. If the slug is longer than `maxLength`, shorten it to the longest prefix made of whole words (ending just before a `-`) that is at most `maxLength` characters. If the first word alone is longer than `maxLength`, cut it to exactly `maxLength` characters.
6. If the result is empty, return `n-a`.

Throw a `TypeError` if `text` is not a string. Do not change the tests.
