#!/usr/bin/env node
import { TOME_CLI_VERSION } from './index.js';

if (process.argv.includes('--version')) {
  process.stdout.write(`${TOME_CLI_VERSION}\n`);
}
