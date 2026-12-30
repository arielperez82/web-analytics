import { describe, expect, it } from 'vitest';

import { missingInputs } from './cutover-inputs';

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
