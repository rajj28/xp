#!/usr/bin/env node
// bin/xp.mjs - CLI entry point
import { main } from '../src/cli.mjs';

const exitCode = await main(process.argv.slice(2));
process.exitCode = exitCode;