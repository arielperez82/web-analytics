import { describe, expect, it } from 'vitest';

import { identityKey, missingFrom, rowKey } from './delta';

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

describe('rowKey', () => {
  const row = {
    timestamp: '2026-12-01 10:00:00',
    session_id: 's',
    action: 'page_hit',
    version: '1',
    payload: '{}',
    tenant_id: '',
    domain: '',
  };

  it('is the same for the same row and differs when any column differs', () => {
    expect(rowKey(row)).toBe(rowKey({ ...row }));
    expect(rowKey(row)).not.toBe(rowKey({ ...row, payload: '{"a":1}' }));
    expect(rowKey(row)).not.toBe(rowKey({ ...row, tenant_id: 't' }));
  });

  it('tells a null session id from an empty one', () => {
    expect(rowKey({ ...row, session_id: null })).not.toBe(
      rowKey({ ...row, session_id: '' })
    );
  });
});

describe('identityKey', () => {
  it('ignores the tenant and domain, so a restamped copy shares the key of its original', () => {
    const original = {
      timestamp: '2026-12-01 10:00:00',
      session_id: 's',
      action: 'page_hit',
      version: '1',
      payload: '{}',
      tenant_id: '',
      domain: '',
    };

    expect(identityKey({ ...original, tenant_id: 't', domain: 'd' })).toBe(
      identityKey(original)
    );
  });
});
