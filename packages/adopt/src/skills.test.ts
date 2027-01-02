/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/code-eval -- files of this repo, found from this one, and the example code in its own skill */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { runCli } from './cli.ts';
import { LOGIN_IGNORE } from './deploy-directory.ts';
import { deployWorkflowCommits } from './deploy-workflow.ts';
import { WORKSPACE } from './deployable.ts';
import { fakeWorkspace } from './fake-workspace.ts';

const root = join(import.meta.dirname, '../../..');
const plugin = 'plugins/web-analytics-adoption';
const COMMIT = 'a'.repeat(40);

const read = (path: string): string => readFileSync(join(root, path), 'utf8');

const skillNames = readdirSync(join(root, plugin, 'skills'));
const skillOf = (name: string): string =>
  read(`${plugin}/skills/${name}/SKILL.md`);

const cliCommands = (markdown: string): readonly (readonly string[])[] =>
  markdown.split('\n').flatMap(line => {
    const [before, after] = line.split('&path:/packages/adopt" ');
    return after !== undefined &&
      before?.includes('pnpm dlx "github:arielperez82/web-analytics#')
      ? [after.trim().split(/\s+/)]
      : [];
  });

const templates = (markdown: string): readonly unknown[] =>
  [...markdown.matchAll(/```yaml\n([\s\S]*?)```/g)].map(
    ([, yaml = '']) => parse(yaml) as unknown
  );

describe('the adoption skills', () => {
  it('are one for a client and one for a deployer', () => {
    expect(skillNames).toEqual(['adopt-client', 'deploy-workspace']);
  });

  it.each(skillNames)('%s only gives commands the CLI knows', async name => {
    const commands = cliCommands(skillOf(name));

    const results = await Promise.all(
      commands.map(args =>
        runCli({
          args: args.map(arg => arg.replace('<commit>', COMMIT)),
          env: {},
          files: {
            read: () => undefined,
            list: () => [],
            write: () => undefined,
          },
          github: () => Promise.resolve(undefined),
          connect: () => fakeWorkspace({}),
          visit: () => Promise.resolve({ status: 404, body: '' }),
          listRemoteTag: () => Promise.resolve(''),
        })
      )
    );

    expect(commands.length).toBeGreaterThanOrEqual(2);
    expect(results.filter(({ exitCode }) => exitCode === 2)).toEqual([]);
  });

  it('give a deploy workflow that passes what the reusable one asks for, by name', () => {
    const skill = skillOf('deploy-workspace');
    const [caller] = templates(skill) as [
      {
        readonly 'run-name': string;
        readonly on: {
          readonly workflow_dispatch: {
            readonly inputs: Readonly<Record<string, unknown>>;
          };
        };
        readonly jobs: Readonly<
          Record<
            string,
            {
              readonly with: Readonly<Record<string, string>>;
              readonly secrets: unknown;
            }
          >
        >;
      },
    ];
    const reusable = parse(read('.github/workflows/deploy-workspace.yml')) as {
      readonly on: {
        readonly workflow_call: {
          readonly inputs: Readonly<Record<string, unknown>>;
        };
      };
    };
    const [job] = Object.values(caller.jobs);

    expect(caller['run-name']).toBe('Tinybird ${{ inputs.action }}');
    expect(Object.keys(caller.on)).toEqual(['workflow_dispatch']);
    expect(Object.keys(job?.with ?? {})).toEqual(
      Object.keys(reusable.on.workflow_call.inputs)
    );
    expect(job?.secrets).toEqual({
      TINYBIRD_TOKEN: '${{ secrets.TINYBIRD_TOKEN }}',
    });
    expect(deployWorkflowCommits(skill, WORKSPACE)).toEqual(['<commit>']);
    expect(skill).toContain(WORKSPACE.workflow);
  });
});

describe('the first setup in deploy-workspace', () => {
  const skill = skillOf('deploy-workspace');
  const positionIn = (text: string): number => skill.indexOf(text);

  it('names the files the CLI writes', () => {
    expect(skill).toContain(WORKSPACE.pin);
    expect(skill).toContain(LOGIN_IGNORE);
  });

  it('has the login file ignored before anyone logs in', () => {
    const pinned = positionIn('pin <commit> --deployer');

    expect(pinned).toBeGreaterThan(0);
    expect(positionIn('tb login --')).toBeGreaterThan(pinned);
  });

  it('has the user confirm the workspace between check and stage', () => {
    const confirm = positionIn('Workspace "<name>"');

    expect(confirm).toBeGreaterThan(positionIn('action=check'));
    expect(positionIn('action=stage')).toBeGreaterThan(confirm);
  });
});

describe('the code adopt-client gives a site', () => {
  const [, snippet = ''] =
    /```typescript\n([\s\S]*?)```/.exec(skillOf('adopt-client')) ?? [];
  const runSnippet = (env: Readonly<Record<string, unknown>>) => {
    const calls: string[] = [];
    const script = snippet
      .replace(/^import .*$/m, '')
      .replaceAll('import.meta.env', 'env');
    runInNewContext(script, {
      env,
      initTinybirdAnalytics: ({ token, host }: Record<string, unknown>) => {
        if (!token || !host)
          throw new Error('Tinybird Analytics requires both');
        calls.push('init');
        return { page: () => calls.push('page') };
      },
    });
    return calls;
  };

  it('records the page view, which starting the client does not', () => {
    const env = {
      PUBLIC_TINYBIRD_TRACKER_TOKEN: 'public',
      PUBLIC_TINYBIRD_HOST: 'https://api.example.test',
    };

    expect(runSnippet(env)).toEqual(['init', 'page']);
  });

  it.each([
    {},
    { PUBLIC_TINYBIRD_TRACKER_TOKEN: '', PUBLIC_TINYBIRD_HOST: '' },
  ])('leaves the page working without its settings: %j', env => {
    expect(runSnippet(env)).toEqual([]);
  });
});

describe('when deploy-workspace says an upgrade is safe', () => {
  const source = 'apps/tinybird/src';
  const importsOf = (file: string): readonly string[] =>
    [...read(`${source}/${file}`).matchAll(/from "\.\/([\w-]+)"/g)].map(
      ([, name = '']) => `${name}.ts`
    );
  const closureOf = (files: readonly string[]): readonly string[] => {
    const all = [...new Set([...files, ...files.flatMap(importsOf)])];
    return all.length === files.length ? all : closureOf(all);
  };

  it('names no file that the stored tables are built from', () => {
    const skill = skillOf('deploy-workspace');
    const tables = closureOf(['datasources.ts', 'materializations.ts']);

    expect(tables).toContain('payload-columns.ts');
    expect(skill).toContain('-- apps/tinybird packages/event-schema');
    expect(skill).toContain('only `endpoints.ts`');
    expect(tables).not.toContain('endpoints.ts');
  });
});

describe('the plugin', () => {
  it('is where the marketplace of this repo says it is', () => {
    const marketplace = JSON.parse(read('.claude-plugin/marketplace.json')) as {
      readonly plugins: readonly {
        readonly name: string;
        readonly source: string;
      }[];
    };

    expect(marketplace.plugins).toHaveLength(1);
    marketplace.plugins.forEach(({ name, source }) => {
      expect(source).toBe(`./${plugin}`);
      expect(existsSync(join(root, source, '.claude-plugin/plugin.json'))).toBe(
        true
      );
      expect(
        JSON.parse(read(`${plugin}/.claude-plugin/plugin.json`))
      ).toMatchObject({ name });
    });
  });
});
