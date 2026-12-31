const CLIENT = 'tinybird-analytics';

type FileEdit = {
  readonly source: string;
  readonly commit: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const clientSpec = (commit: string): string =>
  `github:arielperez82/web-analytics#${commit}&path:/packages/client`;

const clientBuild = (commit: string): string =>
  `${CLIENT}@https://codeload.github.com/arielperez82/web-analytics/tar.gz/${commit}#path:/packages/client`;

const EXISTING_BUILD =
  /tinybird-analytics@https:\/\/codeload\.github\.com\/arielperez82\/web-analytics\/tar\.gz\/[0-9a-f]{40}#path:\/packages\/client/g;

const indentOf = (source: string): string =>
  /^\{\r?\n([ \t]+)/.exec(source)?.[1] ?? '  ';

const withFinalNewline = (source: string): string =>
  source === '' || source.endsWith('\n') ? source : `${source}\n`;

export const pinClientDependency = ({ source, commit }: FileEdit): string => {
  const manifest: unknown = JSON.parse(source);
  if (!isRecord(manifest)) {
    throw new Error('package.json must hold an object.');
  }
  const dependencies = isRecord(manifest['dependencies'])
    ? manifest['dependencies']
    : {};
  return withFinalNewline(
    JSON.stringify(
      {
        ...manifest,
        dependencies: { ...dependencies, [CLIENT]: clientSpec(commit) },
      },
      null,
      indentOf(source)
    )
  );
};

export const pinClientBuild = ({ source, commit }: FileEdit): string => {
  const permitted = source.replace(EXISTING_BUILD, clientBuild(commit));
  if (permitted.includes(clientBuild(commit))) return permitted;

  const permission = `  ${clientBuild(commit)}: true\n`;
  if (/^allowBuilds:[ \t]*$/m.test(source)) {
    return withFinalNewline(source).replace(
      /^allowBuilds:[ \t]*\n/m,
      block => `${block}${permission}`
    );
  }
  if (/^allowBuilds:/m.test(source)) {
    throw new Error(
      'Write allowBuilds in pnpm-workspace.yaml as one package per line, then pin again.'
    );
  }
  return `${withFinalNewline(source)}allowBuilds:\n${permission}`;
};
