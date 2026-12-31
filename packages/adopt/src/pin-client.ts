import { isDeepStrictEqual } from 'node:util';

import { isRecord } from './check.ts';
import { parsedYaml } from './parsed-yaml.ts';

const CLIENT = 'tinybird-analytics';

type FileEdit = {
  readonly source: string;
  readonly commit: string;
};

const clientSpec = (commit: string): string =>
  `github:arielperez82/web-analytics#${commit}&path:/packages/client`;

const clientBuild = (commit: string): string =>
  `${CLIENT}@https://codeload.github.com/arielperez82/web-analytics/tar.gz/${commit}#path:/packages/client`;

const CLIENT_BUILD =
  /^tinybird-analytics@https:\/\/codeload\.github\.com\/arielperez82\/web-analytics\/tar\.gz\/[0-9a-f]{40}#path:\/packages\/client$/;

const CLIENT_BUILD_LINE =
  /^[ \t]+["']?tinybird-analytics@https:\/\/codeload\.github\.com\/arielperez82\/web-analytics\/tar\.gz\/[0-9a-f]{40}#path:\/packages\/client["']?:/;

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

const buildsIn = (source: string): Readonly<Record<string, unknown>> => {
  const workspace = parsedYaml(source);
  const builds = isRecord(workspace) ? workspace['allowBuilds'] : {};
  return isRecord(builds) ? builds : {};
};

export const permitsClientBuild = ({ source, commit }: FileEdit): boolean =>
  buildsIn(source)[clientBuild(commit)] === true;

const indentAt = (line: string | undefined): string =>
  /^[ \t]+/.exec(line ?? '')?.[0] ?? '  ';

const withPermission = (
  lines: readonly string[],
  permission: string
): readonly string[] => {
  const existing = lines.findIndex(line => CLIENT_BUILD_LINE.test(line));
  if (existing >= 0) {
    return lines.flatMap((line, index) => {
      if (index === existing) return [`${indentAt(line)}${permission}`];
      return CLIENT_BUILD_LINE.test(line) ? [] : [line];
    });
  }
  const afterBlock =
    lines.findIndex(line => /^allowBuilds:[ \t]*(?:#|$)/.test(line)) + 1;
  return afterBlock > 0
    ? [
        ...lines.slice(0, afterBlock),
        `${indentAt(lines[afterBlock])}${permission}`,
        ...lines.slice(afterBlock),
      ]
    : [...lines, 'allowBuilds:', `  ${permission}`];
};

const editedSource = ({ source, commit }: FileEdit): string => {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines =
    source === '' ? [] : source.replace(/\r?\n$/, '').split(/\r?\n/);
  return withPermission(lines, `${clientBuild(commit)}: true`)
    .map(line => `${line}${eol}`)
    .join('');
};

const withClientBuild = ({ source, commit }: FileEdit): unknown => {
  const workspace = source.trim() === '' ? {} : parsedYaml(source);
  const others = Object.entries(buildsIn(source)).filter(
    ([name]) => !CLIENT_BUILD.test(name)
  );
  return isRecord(workspace)
    ? {
        ...workspace,
        allowBuilds: {
          ...Object.fromEntries(others),
          [clientBuild(commit)]: true,
        },
      }
    : undefined;
};

export const pinClientBuild = (edit: FileEdit): string => {
  const pinned = editedSource(edit);
  const wanted = withClientBuild(edit);
  if (wanted === undefined || !isDeepStrictEqual(parsedYaml(pinned), wanted)) {
    throw new Error(
      'pnpm-workspace.yaml cannot be edited safely. Under allowBuilds, one package per line, ' +
        `replace any tinybird-analytics entry by hand with "${clientBuild(edit.commit)}: true", then pin again.`
    );
  }
  return pinned;
};
