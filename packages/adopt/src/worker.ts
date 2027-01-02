import { isRecord } from './check.ts';
import { type Environment, type Ports } from './cli-ports.ts';
import { required } from './settings.ts';

export type WorkerTarget = {
  readonly account: string;
  readonly worker: string;
  readonly address: string;
};

export type Binding = {
  readonly name: string;
  readonly type: string;
  readonly text: string;
};

// Undefined means the account has no Worker of that name.
export type ReadWorker = () => Promise<readonly Binding[] | undefined>;

const addressOf = (value: string): string | undefined => {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  return url?.protocol === 'https:' && url.href === `${url.origin}/`
    ? url.origin
    : undefined;
};

const matching = (
  env: Environment,
  name: string,
  { shape, example }: { readonly shape: RegExp; readonly example: string }
): string => {
  const value = required(env, name);
  if (!shape.test(value)) throw new Error(`${name} must be ${example}.`);
  return value;
};

export const workerTarget = (env: Environment): WorkerTarget => {
  const account = matching(env, 'CLOUDFLARE_ACCOUNT_ID', {
    shape: /^[0-9a-f]{32}$/,
    example: 'the 32 letters and digits of the account ID',
  });
  const worker = matching(env, 'DASHBOARD_WORKER', {
    shape: /^[a-z0-9][a-z0-9-]{0,62}$/,
    example: 'lowercase letters, digits and dashes, such as site-dashboard',
  });
  const address = addressOf(required(env, 'DASHBOARD_URL'));
  if (address === undefined) {
    throw new Error(
      'DASHBOARD_URL must be the https address people open, with nothing after the host, such as https://stats.example.com.'
    );
  }
  return { account, worker, address };
};

const bindingOf = (found: unknown): Binding => {
  if (
    !isRecord(found) ||
    typeof found['name'] !== 'string' ||
    typeof found['type'] !== 'string'
  ) {
    throw new Error('Cloudflare answered with a setting that cannot be read.');
  }
  const { name, type, text } = found;
  return { name, type, text: typeof text === 'string' ? text : '' };
};

const bindingsIn = (body: unknown): readonly Binding[] => {
  const result = isRecord(body) ? body['result'] : undefined;
  const bindings = isRecord(result) ? result['bindings'] : undefined;
  if (!Array.isArray(bindings)) {
    throw new Error('Cloudflare answered without the settings of the Worker.');
  }
  return bindings.map(bindingOf);
};

export const readWorkerOf = (
  env: Environment,
  connect: Ports['connect']
): ReadWorker => {
  const { account, worker } = workerTarget(env);
  const cloudflare = connect({
    host: 'https://api.cloudflare.com',
    token: required(env, 'CLOUDFLARE_API_TOKEN'),
  });
  return async () => {
    const { status, body } = await cloudflare({
      path: `/client/v4/accounts/${account}/workers/scripts/${worker}/settings`,
    });
    if (status === 404) return undefined;
    if (status !== 200) {
      throw new Error(
        `Cloudflare answered ${String(status)} for the Worker ${worker}: check CLOUDFLARE_ACCOUNT_ID, and that the token may edit Workers in that account.`
      );
    }
    return bindingsIn(body);
  };
};

export type DashboardOwner =
  | { readonly kind: 'none' }
  | { readonly kind: 'owned'; readonly repo: string; readonly commit: string }
  | { readonly kind: 'unmarked' };

const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;
const COMMIT_HASH = /^[0-9a-f]{40}$/;

const SETTING_TYPES = ['plain_text', 'secret_text'];

const plainText = (bindings: readonly Binding[], name: string): string =>
  bindings.find(
    binding => binding.name === name && binding.type === 'plain_text'
  )?.text ?? '';

export const ownerOf = (bindings: readonly Binding[]): DashboardOwner => {
  const repo = plainText(bindings, 'DEPLOYING_REPO');
  const commit = plainText(bindings, 'DEPLOYED_COMMIT');
  if (repo !== '' || commit !== '') {
    return REPO_NAME.test(repo) && COMMIT_HASH.test(commit)
      ? { kind: 'owned', repo, commit }
      : { kind: 'unmarked' };
  }
  // Setting a secret on a Worker that does not exist makes an empty one, which holds settings and nothing else.
  return bindings.every(({ type }) => SETTING_TYPES.includes(type))
    ? { kind: 'none' }
    : { kind: 'unmarked' };
};

const REQUIRED: readonly (readonly string[])[] = [
  ['NEXTAUTH_URL'],
  ['NEXTAUTH_SECRET'],
  ['GOOGLE_CLIENT_ID'],
  ['GOOGLE_CLIENT_SECRET'],
  ['ALLOWED_EMAILS', 'ALLOWED_EMAIL_DOMAINS'],
];

// With these the dashboard stops treating itself as the real one: it can offer a login that asks for no password.
const REFUSED = ['DASHBOARD_DEV_LOGIN', 'NODE_ENV'];

export const settingProblems = (
  bindings: readonly Binding[]
): readonly string[] => {
  const names = new Set(bindings.map(({ name }) => name));
  return [
    ...REFUSED.filter(name => names.has(name)).map(
      name => `Remove ${name}: it is for development only.`
    ),
    ...REQUIRED.filter(either => !either.some(name => names.has(name))).map(
      either => `Set ${either.join(' or ')}.`
    ),
  ];
};
