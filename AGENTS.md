# AGENTS.md: rules for coding agents in this repo

xp runs any command as a Flagsmith experiment: `xp run <flag> -- <cmd>`. SPEC.md is the contract. docs/FLAGSMITH-FACTS.md is the only source for Flagsmith behaviour.

## Scope
1. Do exactly the task in your prompt. Edit only the files it lists. If another file needs a change, say so in your notes instead.
2. Keep the change small: one function or one fix, about 150 changed lines at most. No refactors, renames, extra files or new dependencies.
3. Read only what the task needs: your files, the SPEC sections it names, and docs/CODEMAP.md (when present) for the exact signatures of modules you call. Never guess a function name, argument or return field. If it is not in SPEC or CODEMAP, write that in your notes.

## Safety
4. Never run git, package installs, docker, hyperfine or hermes. Never read environment variables, .env, .secrets or keys. No network except localhost servers that tests start.
5. Never fabricate numbers, API responses or test results. Label simulated or generated data as simulated.

## Tests
6. Your task names an acceptance command. Run it and keep fixing until it passes.
7. Never delete, skip or weaken a test to make it pass (no .skip, .only, .todo or removed asserts) unless the task tells you to change that test.
8. New tests must be able to fail: assert on real behaviour, not on your own mocks or constants.

## Docs
9. Every file in src/ and bin/ starts with a 2-4 line header comment: what it does, what it exports, and its SPEC section.
10. Finish with NOTES-<task>.md (10 lines at most): what changed, the acceptance command with its exact pass/fail line, and anything unverified. "Blocked: <reason>" is better than a fake pass.
