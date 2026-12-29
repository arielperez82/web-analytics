import { describe, expect, it } from 'vitest';

import { type OldEvent, restamp, type Site, toStoredRow } from './restamp';

const sites: readonly Site[] = [
  {
    tenantId: 'the-adaptive-alchemist',
    domain: 'adaptivealchemist.com',
    hosts: ['www.adaptivealchemist.com', 'adaptivealchemist.com'],
  },
  {
    tenantId: 'ariel-perez-io',
    domain: 'arielperez.io',
    hosts: ['www.arielperez.io', 'arielperez.io'],
  },
];

const eventAt = (
  overrides: Partial<OldEvent> & { readonly href?: string }
): OldEvent => {
  const { href, ...columns } = overrides;
  return {
    timestamp: '2026-12-01 10:00:00',
    session_id: 'session-1',
    action: 'page_hit',
    version: '1',
    payload: JSON.stringify({
      pathname: '/',
      ...(href === undefined ? {} : { href }),
    }),
    tenant_id: '',
    domain: '',
    ...columns,
  };
};

describe('restamp', () => {
  it('gives an untenanted event the tenant and domain of the site whose host is in its href', () => {
    const result = restamp({ sites })(
      eventAt({ href: 'https://www.arielperez.io/about' })
    );

    expect(result).toMatchObject({
      kind: 'stamped',
      event: { tenant_id: 'ariel-perez-io', domain: 'arielperez.io' },
    });
  });

  it('matches the apex host of a site as well as its www host', () => {
    const result = restamp({ sites })(
      eventAt({ href: 'https://adaptivealchemist.com/' })
    );

    expect(result).toMatchObject({
      kind: 'stamped',
      event: {
        tenant_id: 'the-adaptive-alchemist',
        domain: 'adaptivealchemist.com',
      },
    });
  });

  it('leaves every other column of a stamped event as it was', () => {
    const original = eventAt({ href: 'https://www.arielperez.io/' });
    const result = restamp({ sites })(original);

    expect(
      result.kind === 'stamped' && {
        ...result.event,
        tenant_id: '',
        domain: '',
      }
    ).toEqual(original);
  });

  it('does not touch an event that already has a tenant', () => {
    const result = restamp({ sites })(
      eventAt({
        href: 'https://www.arielperez.io/',
        tenant_id: 'other',
        domain: 'other.example',
      })
    );

    expect(result).toEqual({ kind: 'already-tenanted' });
  });

  it('reports the host of an untenanted event that no site claims', () => {
    const result = restamp({ sites })(
      eventAt({ href: 'https://rssamp.com/x' })
    );

    expect(result).toEqual({ kind: 'unmatched', host: 'rssamp.com' });
  });

  it('reports an empty host when the payload has no usable href', () => {
    expect(restamp({ sites })(eventAt({}))).toEqual({
      kind: 'unmatched',
      host: '',
    });
    expect(restamp({ sites })(eventAt({ payload: 'not json' }))).toEqual({
      kind: 'unmatched',
      host: '',
    });
  });
});

describe('toStoredRow', () => {
  it('stores the event unchanged with its own timestamp as the reception time, as the deployment forward query does', () => {
    const event = eventAt({ href: 'https://www.arielperez.io/' });

    expect(toStoredRow(event)).toEqual({
      ...event,
      reception_timestamp: '2026-12-01 10:00:00.000',
    });
  });
});
