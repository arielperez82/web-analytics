import { describe, expect, it } from 'vitest';

import { tinybirdLocalImageProblems } from './tinybird-local-image';

const pinned = (hex: string): string =>
  `tinybirdco/tinybird-local@sha256:${hex.repeat(64)}`;
const workflow = (...images: readonly string[]): string =>
  `jobs:\n${images
    .map(
      (image, index) =>
        `  job${index}:\n    services:\n      tinybird:\n        image: ${image}\n`
    )
    .join('')}`;

describe('tinybirdLocalImageProblems', () => {
  it('accepts workflows that all run the same image pinned by digest', () => {
    expect(
      tinybirdLocalImageProblems({
        'tinybird-local.yml': workflow(pinned('a'), pinned('a')),
        'other.yml': workflow(pinned('a')),
      })
    ).toEqual([]);
  });

  it('reports an image that is not pinned by digest', () => {
    expect(
      tinybirdLocalImageProblems({
        'tinybird-local.yml': workflow(
          pinned('a'),
          'tinybirdco/tinybird-local:latest'
        ),
      })
    ).toEqual([
      'tinybird-local.yml: tinybirdco/tinybird-local:latest is not pinned by digest',
    ]);
  });

  it('reports images pinned to different digests, so CI and local cannot drift apart', () => {
    expect(
      tinybirdLocalImageProblems({
        'tinybird-local.yml': workflow(pinned('a')),
        'other.yml': workflow(pinned('b')),
      })
    ).toEqual([expect.stringContaining('more than one Tinybird Local image')]);
  });

  it('reports workflows that run no Tinybird Local image, since local reads its pin from them', () => {
    expect(tinybirdLocalImageProblems({ 'other.yml': 'jobs: {}\n' })).toEqual([
      expect.stringContaining('no workflow runs Tinybird Local'),
    ]);
  });
});
