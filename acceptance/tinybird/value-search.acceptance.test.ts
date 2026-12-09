import { beforeAll, describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, unknown>;

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14) Chrome/120';
const DESKTOP_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0) Firefox/121';
const CRAWLER = 'Mozilla/5.0 (Linux; Android 10) Googlebot/2.1';

type Arrival = {
  readonly referrer: string;
  readonly location: string;
  readonly userAgent: string;
  readonly campaign: string;
  readonly medium: string;
};

const ARRIVALS: readonly (readonly [Arrival, number])[] = [
  [
    {
      referrer: 'https://news.google.com/',
      location: 'GB',
      userAgent: IPHONE,
      campaign: 'Spring_Sale',
      medium: 'email',
    },
    3,
  ],
  [
    {
      referrer: 'https://google.com/',
      location: 'DE',
      userAgent: ANDROID_CHROME,
      campaign: 'spring-promo',
      medium: 'cpc',
    },
    2,
  ],
  [
    {
      referrer: 'https://bing.com/',
      location: 'GR',
      userAgent: DESKTOP_FIREFOX,
      campaign: 'autumn',
      medium: 'social',
    },
    1,
  ],
];

describe.concurrent('searching the values a filter can take', () => {
  const env = inject('tinybird');
  const scope: Scope = createScope();

  const read = (pipe: string, params: Readonly<Record<string, string>>) =>
    pipeRows<Row>(env, pipe, {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });

  beforeAll(async () => {
    await ingestEvents(env, [
      ...ARRIVALS.flatMap(([arrival, sessions]) =>
        Array.from({ length: sessions }, () =>
          createPageHitEvent({
            ...scope,
            pathname: '/',
            referrer: arrival.referrer,
            location: arrival.location,
            userAgent: arrival.userAgent,
            utm: {
              utm_medium: arrival.medium,
              utm_campaign: arrival.campaign,
            },
          })
        )
      ),
      createPageHitEvent({
        ...scope,
        pathname: '/',
        referrer: 'https://googlebot.example/',
        location: 'GQ',
        userAgent: CRAWLER,
      }),
    ]);
    await waitForRow(
      () => read('visitor_counts', { include_bots: '1' }),
      rows => Number(rows[0]?.sessions) === 7
    );
  });

  it.each([
    ['top_sources', 'referrer', 'GOOGLE', ['news.google.com', 'google.com']],
    ['top_locations', 'location', 'g', ['GB', 'GR']],
    ['top_devices', 'device', 'MOBILE', ['mobile-ios', 'mobile-android']],
    ['top_browsers', 'browser', 'fire', ['firefox']],
    ['channels', 'channel', 'AI', ['Email', 'Paid']],
    ['campaigns', 'campaign', 'SPRING', ['spring_sale', 'spring-promo']],
  ] as const)(
    '%s lists the %s values holding the text, ignoring case, busiest first and bots left out',
    async (pipe, label, search, expected) => {
      const rows = await read(pipe, { search, dimensions: 'campaign' });

      expect(rows.map(row => row[label])).toEqual(expected);
    }
  );

  it.each([
    ['top_sources', 'referrer'],
    ['channels', 'channel'],
  ] as const)('%s keeps a search to its limit', async (pipe, label) => {
    const rows = await read(pipe, { search: 'o', limit: '1' });

    expect(rows.map(row => row[label])).toHaveLength(1);
  });
});
