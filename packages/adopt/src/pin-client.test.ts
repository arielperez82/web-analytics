import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  permitsClientBuild,
  pinClientBuild,
  pinClientDependency,
} from './pin-client.ts';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

const specAt = (commit: string): string =>
  `github:arielperez82/web-analytics#${commit}&path:/packages/client`;

const buildAt = (commit: string): string =>
  `tinybird-analytics@https://codeload.github.com/arielperez82/web-analytics/tar.gz/${commit}#path:/packages/client`;

const manifest = (fields: Readonly<Record<string, unknown>>): string =>
  `${JSON.stringify({ name: 'site', ...fields }, null, 2)}\n`;

describe('pinClientDependency', () => {
  it('moves an existing dependency to the new commit and leaves the rest alone', () => {
    const source = manifest({
      dependencies: {
        astro: '^7',
        'tinybird-analytics': specAt(OLD),
        zod: '^4',
      },
    });

    expect(pinClientDependency({ source, commit: NEW })).toBe(
      source.replace(OLD, NEW)
    );
  });

  it('adds the dependency to a site that does not have it', () => {
    const pinned: unknown = JSON.parse(
      pinClientDependency({
        source: manifest({ dependencies: { astro: '^7' } }),
        commit: NEW,
      })
    );

    expect(pinned).toEqual({
      name: 'site',
      dependencies: { astro: '^7', 'tinybird-analytics': specAt(NEW) },
    });
  });

  it('adds a dependencies block to a site that has none', () => {
    const pinned: unknown = JSON.parse(
      pinClientDependency({ source: manifest({}), commit: NEW })
    );

    expect(pinned).toEqual({
      name: 'site',
      dependencies: { 'tinybird-analytics': specAt(NEW) },
    });
  });

  it('keeps the indentation of the file', () => {
    const source = `{\n    "name": "site"\n}\n`;

    expect(pinClientDependency({ source, commit: NEW })).toContain(
      '\n    "dependencies": {\n        "tinybird'
    );
  });

  it('refuses a package.json that is not an object', () => {
    expect(() => pinClientDependency({ source: '[]', commit: NEW })).toThrow(
      'package.json must hold an object'
    );
  });
});

describe('pinClientBuild', () => {
  it('lets pnpm build the client in a workspace file that is empty', () => {
    expect(pinClientBuild({ source: '', commit: NEW })).toBe(
      `allowBuilds:\n  ${buildAt(NEW)}: true\n`
    );
  });

  it('moves the existing permission to the new commit', () => {
    const source = `allowBuilds:\n  esbuild: true\n  ${buildAt(OLD)}: true\n  sharp: true\nother: 1\n`;

    expect(pinClientBuild({ source, commit: NEW })).toBe(
      source.replace(OLD, NEW)
    );
  });

  it('adds the permission to an existing allowBuilds block', () => {
    expect(
      pinClientBuild({
        source: 'allowBuilds:\n  esbuild: true\nother: 1\n',
        commit: NEW,
      })
    ).toBe(
      `allowBuilds:\n  ${buildAt(NEW)}: true\n  esbuild: true\nother: 1\n`
    );
  });

  it('adds the block after other settings, on a line of its own', () => {
    expect(
      pinClientBuild({ source: 'packages:\n  - apps/*', commit: NEW })
    ).toBe(`packages:\n  - apps/*\nallowBuilds:\n  ${buildAt(NEW)}: true\n`);
  });

  it('refuses an allowBuilds written on one line, which it cannot edit safely', () => {
    expect(() =>
      pinClientBuild({
        source: 'allowBuilds: { esbuild: true }\n',
        commit: NEW,
      })
    ).toThrow('allowBuilds');
  });

  it.each([
    ['four spaces', 'allowBuilds:\n    esbuild: true\nother: 1\n'],
    ['Windows line ends', 'allowBuilds:\r\n  esbuild: true\r\nother: 1\r\n'],
    [
      'a comment first',
      'allowBuilds: # builds\n  # native\n  esbuild: true\nother: 1\n',
    ],
    [
      'an old entry in a comment',
      `allowBuilds:\n  # ${buildAt(OLD)}: true\n  esbuild: true\nother: 1\n`,
    ],
    [
      'an old entry set to false',
      `allowBuilds:\n  ${buildAt(OLD)}: false\n  esbuild: true\nother: 1\n`,
    ],
    [
      'a quoted old entry',
      `allowBuilds:\n  '${buildAt(OLD)}': true\n  esbuild: true\nother: 1\n`,
    ],
    [
      'two old entries',
      `allowBuilds:\n  ${buildAt(OLD)}: true\n  ${buildAt('c'.repeat(40))}: true\n  esbuild: true\nother: 1\n`,
    ],
  ])(
    'leaves one permission, for the new commit, in a file with %s',
    (_, source) => {
      const pinned = pinClientBuild({ source, commit: NEW });

      expect(parse(pinned)).toEqual({
        allowBuilds: { [buildAt(NEW)]: true, esbuild: true },
        other: 1,
      });
    }
  );

  it('keeps the line ends of the file', () => {
    const pinned = pinClientBuild({ source: 'other: 1\r\n', commit: NEW });

    expect(pinned).toBe(
      `other: 1\r\nallowBuilds:\r\n  ${buildAt(NEW)}: true\r\n`
    );
  });

  it.each([
    ['is not valid YAML', 'other: [1\n'],
    [
      'has the client under another setting',
      `allowBuilds:\n  esbuild: true\nother:\n  ${buildAt(OLD)}: true\n`,
    ],
  ])(
    'refuses a file that %s, instead of reporting it as pinned',
    (_, source) => {
      expect(() => pinClientBuild({ source, commit: NEW })).toThrow('by hand');
    }
  );
});

describe('permitsClientBuild', () => {
  it.each([
    [true, `allowBuilds:\n  ${buildAt(NEW)}: true\n`],
    [false, `allowBuilds:\n  ${buildAt(NEW)}: false\n`],
    [false, `allowBuilds:\n  # ${buildAt(NEW)}: true\n`],
    [false, `other:\n  ${buildAt(NEW)}: true\n`],
    [false, `allowBuilds:\n  ${buildAt(OLD)}: true\n`],
    [false, 'allowBuilds: [\n'],
    [false, ''],
  ])('is %s for %j', (permitted, source) => {
    expect(permitsClientBuild({ source, commit: NEW })).toBe(permitted);
  });
});
