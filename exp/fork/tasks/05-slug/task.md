# Make a URL slug

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `slugify(text, maxLength = 60)` in `src/slug.mjs`, for URL slugs like `hello-world`.

- Lowercase the text; letters with accents become plain letters (`é` becomes `e`).
- Every run of characters other than `a-z` and `0-9` becomes a single `-`, with no `-` at the start or end.
- The slug is at most `maxLength` characters long.
- Throw a `TypeError` if `text` is not a string.

The project's CI runs a larger test suite than the tests in `test/`. Do not change the tests.
