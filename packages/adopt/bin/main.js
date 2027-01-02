#!/usr/bin/env node
import { connectTo, filesIn, githubOf, tagsOf, visit } from './adapters.js';
import { runCli } from './cli.js';
const { exitCode, output } = await runCli({
    args: process.argv.slice(2),
    env: process.env,
    connect: connectTo,
    visit,
    github: githubOf(process.cwd()),
    files: filesIn(process.cwd()),
    listRemoteTag: tagsOf('https://github.com/arielperez82/web-analytics.git'),
});
(exitCode === 0 ? process.stdout : process.stderr).write(output);
process.exitCode = exitCode;
