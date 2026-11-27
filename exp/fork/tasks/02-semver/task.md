# Compare two versions

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `compareVersions(a, b)` in `src/semver.mjs` using Semantic Versioning precedence. Return `-1` if a < b, `0` if equal, `1` if a > b.

- Versions look like `1.2.3`, `1.2.3-beta.1` or `1.2.3+build.5`.
- A prerelease version is lower than the same version without one.
- Throw a `TypeError` for an invalid version or a non-string argument.

The project's CI runs a larger test suite than the tests in `test/`. Do not change the tests.
