/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/code-eval -- files of this repo, found from this one, and the example code in its own skill */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { runCli } from './cli.ts';
import { LOGIN_IGNORE } from './deploy-directory.ts';
import { deployWorkflowCommits } from './deploy-workflow.ts';
import { DASHBOARD, WORKSPACE } from './deployable.ts';
import { fakeWorkspace } from './fake-workspace.ts';
import { settingProblems } from './worker.ts';

const root = join(import.meta.dirname, '../../..');
const plugin = 'plugins/web-analytics-adoption';
const COMMIT = 'a'.repeat(40);

type CallingWorkflow = {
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
};

type ReusableWorkflow = {
  readonly on: {
    readonly workflow_call: {
      readonly inputs: Readonly<Record<string, unknown>>;
      readonly secrets: Readonly<Record<string, unknown>>;
    };
  };
};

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
  it('are one for a client, one for a dashboard and one for a workspace', () => {
    expect(skillNames).toEqual([
      'adopt-client',
      'deploy-dashboard',
      'deploy-workspace',
    ]);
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

  it.each([
    {
      name: 'deploy-workspace',
      title: 'Tinybird ${{ inputs.action }}',
      deployable: WORKSPACE,
    },
    {
      name: 'deploy-dashboard',
      title: 'Dashboard ${{ inputs.action }}',
      deployable: DASHBOARD,
    },
  ])(
    '$name gives a workflow that passes what the reusable one asks for, by name',
    ({ name, title, deployable }) => {
      const skill = skillOf(name);
      const [caller] = templates(skill) as [CallingWorkflow];
      const reusable = parse(
        read(`.github/workflows/${deployable.reusableWorkflow}`)
      ) as ReusableWorkflow;
      const [job] = Object.values(caller.jobs);
      const { token } = deployable.settings;

      expect(caller['run-name']).toBe(title);
      expect(Object.keys(caller.on)).toEqual(['workflow_dispatch']);
      expect(Object.keys(job?.with ?? {})).toEqual(
        Object.keys(reusable.on.workflow_call.inputs)
      );
      expect(Object.keys(reusable.on.workflow_call.secrets)).toEqual([token]);
      expect(job?.secrets).toEqual({ [token]: `\${{ secrets.${token} }}` });
      expect(deployWorkflowCommits(skill, deployable)).toEqual(['<commit>']);
      expect(skill).toContain(deployable.workflow);
      expect(skill).toContain(deployable.pin);
    }
  );
});

describe('the first setup in deploy-dashboard', () => {
  const skill = skillOf('deploy-dashboard');
  const positionIn = (text: string): number => skill.indexOf(text);
  const commands = skill
    .split('\n')
    .filter(line => /^(pnpm|npx|openssl|echo|printf|gh|wrangler) /.test(line));

  it('sets every setting the guard asks for', () => {
    const set = commands.flatMap(
      line => /secret put (\w+)/.exec(line)?.[1] ?? []
    );

    expect(
      settingProblems(set.map(name => ({ name, type: '', text: '' })))
    ).toEqual([]);
  });

  it('looks whether the name is free before it sets anything there', () => {
    expect(positionIn('secret list --name')).toBeGreaterThan(0);
    expect(positionIn('secret put')).toBeGreaterThan(
      positionIn('secret list --name')
    );
  });

  it('names every GitHub setting the deploy reads', () => {
    Object.values(DASHBOARD.settings.variables).forEach(name => {
      expect(skill).toContain(`gh variable set ${name} `);
    });
    expect(skill).toContain(`gh secret set ${DASHBOARD.settings.token}`);
  });

  it('registers the address that the live check looks for', () => {
    expect(skill).toContain('<address>/api/auth/callback/google');
  });

  it('has the user confirm the Worker between check and deploy', () => {
    const confirm = positionIn('Worker "<name>"');

    expect(confirm).toBeGreaterThan(positionIn('action=check'));
    expect(positionIn('action=deploy')).toBeGreaterThan(confirm);
  });

  it('makes sure the chosen version has the deploy workflow', () => {
    const check = positionIn(
      `contents/.github/workflows/${DASHBOARD.reusableWorkflow}?ref=<commit>`
    );

    expect(check).toBeGreaterThan(0);
    expect(positionIn('pin <commit> --dashboard')).toBeGreaterThan(check);
  });

  it('has the commit of an upgrade, and of a way back, checked like the first one', () => {
    const later = skill.slice(positionIn('## Upgrading and going back'));
    const check = later.indexOf('both checks of step 1');

    expect(check).toBeGreaterThan(0);
    expect(later.indexOf('pin the new commit')).toBeGreaterThan(check);
    expect(later.indexOf('pin the earlier commit')).toBeGreaterThan(check);
  });

  it('looks for settings another deploy may use before it writes any on GitHub', () => {
    const list = positionIn('gh secret list');

    expect(list).toBeGreaterThan(0);
    expect(positionIn('gh variable list')).toBeGreaterThan(0);
    expect(positionIn('gh variable set')).toBeGreaterThan(list);
    expect(positionIn('gh secret set')).toBeGreaterThan(list);
  });

  it('keeps a public mail provider from letting everyone in', () => {
    expect(skill).toMatch(/never.*gmail\.com/is);
  });

  it('gives the sign-in address itself, so that no secret is pasted in its place', () => {
    expect(
      commands.filter(line => line.includes('secret put NEXTAUTH_URL'))
    ).toEqual([
      'echo "<address>" | pnpm dlx wrangler@4 secret put NEXTAUTH_URL --name <worker>',
    ]);
  });

  it('tells the client ID, which is public, from the client secret', () => {
    expect(skill).toMatch(/GOOGLE_CLIENT_ID` is public.*GOCSPX-/s);
  });

  it('says what to do when a secret was set as the sign-in address', () => {
    const wrongAddress = skill.slice(positionIn('would send people back to'));

    expect(wrongAddress).toContain('<address>/api/auth/providers');
    expect(wrongAddress).toMatch(/delete the old one/i);
    expect(wrongAddress).toContain('analytics-v3');
  });

  it('puts no value of a secret in a command', () => {
    expect(
      commands.filter(
        line =>
          /secret (put|set)/.test(line) &&
          !line.includes('secret put NEXTAUTH_URL') &&
          /--body|echo|printf/.test(line)
      )
    ).toEqual([]);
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

describe('docs/adoption.md', () => {
  it.each(skillNames)('says what %s is for, and where to read it', name => {
    const docs = read('docs/adoption.md');

    expect(docs).toContain(`\`${name}\``);
    expect(docs).toContain(`/skills/${name}/SKILL.md`);
  });
});
