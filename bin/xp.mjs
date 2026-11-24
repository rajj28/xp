#!/usr/bin/env node
// bin/xp.mjs - CLI entry point (SPEC 4.7). Exports nothing: runs main() from src/cli.mjs
// and exits with its code (for `xp run`, always the wrapped command's exit code).
import { main } from '../src/cli.mjs';

const exitCode = await main(process.argv.slice(2));
process.exitCode = exitCode;
// A Flagsmith request abandoned after a fail-open timeout keeps a socket open, which would
// hold the process until the server answers. Let stdio drain, then exit. unref() lets a
// clean run exit on its own without waiting for this timer.
setTimeout(() => process.exit(exitCode), 50).unref();
