import { tenantScopeSql } from "./tenant";

export const botGuardSql = (honoursDeviceFilter: boolean): string =>
  honoursDeviceFilter
    ? "Int32(include_bots, 0) != 1 and String(device, '') != 'bot'"
    : "Int32(include_bots, 0) != 1";

type SessionVisits = {
  readonly window: string;
  readonly honoursDeviceFilter: boolean;
  readonly extraColumns?: string;
  readonly filters?: string;
};

export const sessionVisitsSql = ({ window, honoursDeviceFilter, extraColumns = "", filters = "" }: SessionVisits): string => `
        SELECT
            tenant_id,
            domain,
            session_id,
            any(visitor_id) as visitor_id,
            any(id_mode) as id_mode,
            min(timestamp) as started_at,
            argMin(lower(utm_medium), timestamp) as utm_medium,
            argMin(domainWithoutWWW(referrer), timestamp) as referrer_domain,
            argMin(current_domain, timestamp) as site_domain,
            count() as hits${extraColumns}
        FROM analytics_hits
        WHERE ${window}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = {{ String(domain, description="Filter by domain") }}
            {% end %}
            {% if ${botGuardSql(honoursDeviceFilter)} %}
            AND is_bot = 0
            {% end %}${filters}
        GROUP BY tenant_id, domain, session_id
      `;

type VisitorCampaigns = {
  readonly window: string;
  readonly extraColumns?: string;
};

export const visitorCampaignsSql = ({ window, extraColumns = "" }: VisitorCampaigns): string => `
        SELECT
            tenant_id,
            domain,
            visitor_id,
            argMinIf(lower(utm_medium), timestamp, utm_medium != '') as campaign_medium,
            minIf(timestamp, utm_medium != '') as campaign_at${extraColumns}
        FROM analytics_hits
        WHERE visitor_id != ''
            AND id_mode IN ('daily_direct', 'daily_proxy')
            AND ${window}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = {{ String(domain, description="Filter by domain") }}
            {% end %}
            {% if Int32(include_bots, 0) != 1 %}
            AND is_bot = 0
            {% end %}
        GROUP BY tenant_id, domain, visitor_id
        HAVING countIf(utm_medium != '') > 0
      `;

export const inheritsCampaignSql = `v.utm_medium = '' AND v.id_mode IN ('daily_direct', 'daily_proxy') AND c.campaign_medium != '' AND c.campaign_at <= v.started_at`;

type FirstTouch = {
  readonly sessions: string;
  readonly visitorCampaigns: string;
  readonly extraColumns?: string;
};

export const firstTouchSql = ({ sessions, visitorCampaigns, extraColumns = "" }: FirstTouch): string => `
        SELECT
            v.session_id as session_id,
            if(${inheritsCampaignSql}, c.campaign_medium, v.utm_medium) as utm_medium,
            v.referrer_domain as referrer_domain,
            v.site_domain as site_domain,
            v.hits as hits${extraColumns}
        FROM ${sessions} v
        LEFT JOIN ${visitorCampaigns} c
            ON v.tenant_id = c.tenant_id AND v.domain = c.domain AND v.visitor_id = c.visitor_id
      `;

export const sessionUtmColumnsSql = (columns: readonly string[]): string =>
  columns
    .map(
      (column) => `,
            argMin(lower(${column}), timestamp) as ${column}`,
    )
    .join("");

export const visitorUtmColumnsSql = (columns: readonly string[]): string =>
  columns
    .map(
      (column) => `,
            argMinIf(lower(${column}), timestamp, utm_medium != '') as campaign_${column}`,
    )
    .join("");

export const firstTouchUtmColumnsSql = (columns: readonly string[]): string =>
  columns
    .map(
      (column) => `,
            if(${inheritsCampaignSql}, c.campaign_${column}, v.${column}) as ${column}`,
    )
    .join("");

export const channelSql = `multiIf(
                match(utm_medium, '^(cpc|ppc|paid.*|display|cpm|retargeting)$'), 'Paid',
                match(utm_medium, '^(e-?mail|newsletter)$'), 'Email',
                match(utm_medium, '^(social|social-media|sm)$'), 'Social',
                referrer_domain = '' OR referrer_domain = site_domain, 'Direct',
                match(referrer_domain, '(^|\\.)(google|bing|duckduckgo|yahoo|baidu|ecosia|yandex)\\.') OR referrer_domain = 'search.brave.com', 'Organic Search',
                match(referrer_domain, '(^|\\.)(facebook|instagram|linkedin|twitter|reddit|pinterest|tiktok|youtube)\\.com$') OR referrer_domain IN ('t.co', 'x.com', 'lnkd.in', 'news.ycombinator.com'), 'Social',
                'Referral'
            )`;

export const sourceSql = "domainWithoutWWW(referrer)";

export const sourceKeptSql = `${sourceSql} != current_domain`;
