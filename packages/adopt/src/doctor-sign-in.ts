import { type Check, fail, isRecord, ok } from './check.ts';
import { type Visit } from './cli-ports.ts';

type SignIn = { readonly address: string; readonly visit: Visit };

const pageFinding = (page: string, status: number): Omit<Check, 'name'> => {
  if (status === 200) return ok(`${page} opens.`);
  return status === 0
    ? fail(`${page} cannot be reached.`)
    : fail(`${page} answered ${String(status)}.`);
};

const checkPage = async ({ address, visit }: SignIn): Promise<Check> => {
  const page = `${address}/login`;
  const { status } = await visit(page);
  return { name: 'sign-in page', ...pageFinding(page, status) };
};

const checkGoogle = async ({ address, visit }: SignIn): Promise<Check> => {
  const name = 'sign-in with Google';
  const callback = `${address}/api/auth/callback/google`;
  const list = `${address}/api/auth/providers`;
  const { status, body } = await visit(list);
  if (status !== 200) return { name, ...pageFinding(list, status) };
  const providers = isRecord(body) ? body : {};
  const google = providers['google'];
  if (Object.keys(providers).join() !== 'google' || !isRecord(google)) {
    return {
      name,
      ...fail(`${address} must offer Google, and no other way to sign in.`),
    };
  }
  return {
    name,
    ...(google['callbackUrl'] === callback
      ? ok(`Google sends people back to ${callback}.`)
      : fail(
          `Google would send people back to another address, which is not shown because it may be a secret set by mistake: NEXTAUTH_URL must be ${address}.`
        )),
  };
};

export const checkSignIn = (signIn: SignIn): Promise<readonly Check[]> =>
  Promise.all([checkPage(signIn), checkGoogle(signIn)]);
