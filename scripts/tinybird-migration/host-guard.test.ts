import { describe, expect, it } from 'vitest';

import { assertTargetAllowed } from './host-guard';

describe('assertTargetAllowed', () => {
  it.each([
    'http://localhost:7181',
    'http://127.0.0.1:7191',
    'http://[::1]:7181',
  ])('allows the local host %s', host => {
    expect(() => assertTargetAllowed({ host })).not.toThrow();
  });

  it('refuses a cloud host that was not named', () => {
    expect(() =>
      assertTargetAllowed({ host: 'https://api.eu-west-1.aws.tinybird.co' })
    ).toThrow(/not a local host/);
  });

  it('refuses a cloud host when a different host was named', () => {
    expect(() =>
      assertTargetAllowed({
        host: 'https://api.eu-west-1.aws.tinybird.co',
        allowCloudHost: 'https://api.tinybird.co',
      })
    ).toThrow(/not a local host/);
  });

  it('allows a cloud host only when it is named exactly', () => {
    const host = 'https://api.eu-west-1.aws.tinybird.co';

    expect(() =>
      assertTargetAllowed({ host, allowCloudHost: host })
    ).not.toThrow();
  });

  it('refuses a host it cannot read', () => {
    expect(() => assertTargetAllowed({ host: '' })).toThrow(/not a local host/);
    expect(() => assertTargetAllowed({ host: 'not a url' })).toThrow(
      /not a local host/
    );
  });

  it('refuses a look-alike host that only starts with localhost', () => {
    expect(() =>
      assertTargetAllowed({ host: 'http://localhost.evil.example' })
    ).toThrow(/not a local host/);
  });
});
