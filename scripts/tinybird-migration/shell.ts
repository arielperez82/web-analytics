import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

const withInput = (input: string): typeof execute =>
  ((...args: Parameters<typeof execute>) => {
    const pending = execute(...args);
    pending.child.stdin?.end(input);
    return pending;
  }) as typeof execute;

export const run = withInput('');

const answerYesToTheUntrackedFolderPrompt = withInput('y\n');

export const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

export const flag = (name: string): boolean =>
  process.argv.includes(`--${name}`);

export const say = (message: string): void => {
  process.stdout.write(
    `[${new Date().toISOString().slice(11, 19)}] ${message}\n`
  );
};

const failure = (error: unknown, token: string): Error => {
  const { message, stderr, stdout } = error as {
    message: string;
    stderr?: string;
    stdout?: string;
  };
  const tail = `${stdout ?? ''}\n${stderr ?? ''}`
    .trim()
    .split('\n')
    .slice(-15)
    .join('\n');
  return new Error(`${message}\n${tail}`.split(token).join('<token>'));
};

export const tb = async (
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly host: string;
    readonly token: string;
  }
) => {
  try {
    return await answerYesToTheUntrackedFolderPrompt(
      'tb',
      ['--cloud', '--host', options.host, '--token', options.token, ...args],
      {
        cwd: options.cwd,
        env: { ...process.env, TB_VERSION_WARNING: '0' },
        maxBuffer: 64 * 1024 * 1024,
      }
    );
  } catch (error) {
    throw failure(error, options.token);
  }
};
