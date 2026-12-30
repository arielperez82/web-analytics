import { describe, expect, it } from 'vitest';

import { fallbackSite, missingInputs } from './cutover-inputs';
import type { Site } from './restamp';

const complete = {
  command: 'plan',
  host: 'https://api.example.tinybird.co',
  since: '2026-12-30 00:00:00',
  token: 'secret',
};

describe('missingInputs', () => {
  it('reports nothing when every input is given', () => {
    expect(missingInputs(complete)).toEqual([]);
  });

  it('names an empty token as TINYBIRD_TOKEN, since an empty read looks like a missing one', () => {
    expect(missingInputs({ ...complete, token: '' })).toEqual([
      'TINYBIRD_TOKEN (not set or empty)',
    ]);
  });

  it('names a token that is not set at all', () => {
    expect(missingInputs({ ...complete, token: undefined })).toEqual([
      'TINYBIRD_TOKEN (not set or empty)',
    ]);
  });

  it('names a missing host and a missing since', () => {
    expect(
      missingInputs({ ...complete, host: undefined, since: undefined })
    ).toEqual(['--host', '--since']);
  });

  it('refuses a command that is neither plan nor finish', () => {
    expect(missingInputs({ ...complete, command: 'promote' })).toEqual([
      'command (plan or finish, got "promote")',
    ]);
  });

  it('refuses a missing command', () => {
    expect(missingInputs({ ...complete, command: undefined })).toEqual([
      'command (plan or finish, got nothing)',
    ]);
  });

  it('lists every problem at once', () => {
    expect(
      missingInputs({
        command: undefined,
        host: undefined,
        since: undefined,
        token: undefined,
      })
    ).toHaveLength(4);
  });
});

const sites: readonly Site[] = [
  {
    tenantId: 'the-adaptive-alchemist',
    domain: 'adaptivealchemist.com',
    hosts: ['adaptivealchemist.com'],
  },
  { tenantId: 'ariel-perez-io', domain: 'arielperez.io', hosts: [] },
];

describe('fallbackSite', () => {
  it('is no site when no default tenant is asked for', () => {
    expect(fallbackSite({ sites, tenantId: undefined })).toBeUndefined();
  });

  it('finds the site of the named tenant', () => {
    expect(fallbackSite({ sites, tenantId: 'the-adaptive-alchemist' })).toEqual(
      sites[0]
    );
  });

  it('fails rather than stamp nothing when the tenant is in no site', () => {
    expect(() =>
      fallbackSite({ sites, tenantId: 'adaptive-alchemist' })
    ).toThrow(/adaptive-alchemist.*the-adaptive-alchemist, ariel-perez-io/);
  });
});
