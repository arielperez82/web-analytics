import { describe, expect, it } from 'vitest';

import { missingFrom } from './delta';

const row = (key: string, extra = '') => ({ key, extra });

describe('missingFrom', () => {
  it('returns the live rows whose key is not among the kept keys', () => {
    const live = [row('a'), row('b'), row('c')];

    expect(missingFrom({ live, keptKeys: ['a', 'c'] })).toEqual([row('b')]);
  });

  it('counts duplicates: two identical live rows with one kept leaves one missing', () => {
    const live = [row('a', '1'), row('a', '2')];

    expect(missingFrom({ live, keptKeys: ['a'] })).toEqual([row('a', '2')]);
  });

  it('returns nothing when everything was kept', () => {
    expect(
      missingFrom({ live: [row('a'), row('b')], keptKeys: ['b', 'a'] })
    ).toEqual([]);
  });

  it('does not change its inputs', () => {
    const live = [row('a'), row('b')];
    const keptKeys = ['a'];

    missingFrom({ live, keptKeys });

    expect(live).toEqual([row('a'), row('b')]);
    expect(keptKeys).toEqual(['a']);
  });
});
