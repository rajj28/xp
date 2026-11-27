# Compare versions

**GENERATED QA FIXTURE — simulated task data for prototype testing only.**

Implement `compareVersions(a, b)` in `src/semver.mjs`. Return `-1` if a < b, `0` if they are equal and `1` if a > b.

Rules:
- A version is `MAJOR.MINOR.PATCH`, optionally followed by `-PRERELEASE` and then `+BUILD`. A leading `v` or `V` is allowed.
- Compare MAJOR, then MINOR, then PATCH numerically.
- A version with a prerelease is lower than the same version without one.
- Prerelease identifiers are separated by dots and compared left to right: two numeric identifiers compare numerically; two alphanumeric identifiers compare in ASCII order; a numeric identifier is lower than an alphanumeric one. If all compared identifiers are equal, the version with fewer identifiers is lower.
- Build metadata is ignored when comparing.
- Identifiers contain only `[0-9A-Za-z-]` and are never empty. Numeric parts (MAJOR, MINOR, PATCH and numeric prerelease identifiers) must not have leading zeros.
- Throw a `TypeError` for an invalid version or a non-string argument.

Do not change the tests.
