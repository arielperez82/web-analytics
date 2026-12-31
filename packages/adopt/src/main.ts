#!/usr/bin/env node
import { filesIn, tagsOf } from './adapters.ts';
import { runCli } from './cli.ts';

const { exitCode, output } = await runCli({
  args: process.argv.slice(2),
  files: filesIn(process.cwd()),
  listRemoteTag: tagsOf('https://github.com/arielperez82/web-analytics.git'),
});

(exitCode === 0 ? process.stdout : process.stderr).write(output);
process.exitCode = exitCode;
