import { isRecord } from './check.ts';

const OLDEST_PNPM = 11;

const packageManagerOf = (manifest: string): string | undefined => {
  const parsed: unknown = JSON.parse(manifest);
  const named = isRecord(parsed) ? parsed['packageManager'] : undefined;
  return typeof named === 'string' ? named : undefined;
};

export const requireInstallable = (manifest: string): void => {
  const named = packageManagerOf(manifest);
  if (named === undefined) return;
  const major = Number(/^pnpm@(\d+)\./.exec(named)?.[1] ?? 0);
  if (major >= OLDEST_PNPM) return;
  throw new Error(
    `The client needs pnpm ${String(OLDEST_PNPM)} or later, and package.json names ${named}. Move the site to it first.`
  );
};
