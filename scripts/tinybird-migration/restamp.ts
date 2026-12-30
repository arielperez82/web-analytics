export type OldEvent = {
  readonly timestamp: string;
  readonly session_id: string | null;
  readonly action: string;
  readonly version: string;
  readonly payload: string;
  readonly tenant_id: string;
  readonly domain: string;
};

export type Site = {
  readonly tenantId: string;
  readonly domain: string;
  readonly hosts: readonly string[];
};

export type Restamped =
  | {
      readonly kind: 'stamped';
      readonly event: OldEvent;
      readonly fallbackFor?: string;
    }
  | { readonly kind: 'already-tenanted' }
  | { readonly kind: 'unmatched'; readonly host: string };

const hostOf = (payload: string): string => {
  try {
    const parsed: unknown = JSON.parse(payload);
    const href =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as { readonly href?: unknown }).href
        : undefined;
    return typeof href === 'string' ? new URL(href).hostname.toLowerCase() : '';
  } catch {
    return '';
  }
};

const stampedWith = (
  event: OldEvent,
  site: Site
): { readonly kind: 'stamped'; readonly event: OldEvent } => ({
  kind: 'stamped',
  event: { ...event, tenant_id: site.tenantId, domain: site.domain },
});

export const restamp =
  ({
    sites,
    fallback,
  }: {
    readonly sites: readonly Site[];
    readonly fallback?: Site;
  }) =>
  (event: OldEvent): Restamped => {
    if (event.tenant_id !== '') return { kind: 'already-tenanted' };
    const host = hostOf(event.payload);
    const site = sites.find(candidate => candidate.hosts.includes(host));
    if (site !== undefined) return stampedWith(event, site);
    return fallback === undefined
      ? { kind: 'unmatched', host }
      : { ...stampedWith(event, fallback), fallbackFor: host };
  };

export type StoredRow = OldEvent & { readonly reception_timestamp: string };

export const toStoredRow = (event: OldEvent): StoredRow => ({
  ...event,
  reception_timestamp: `${event.timestamp}.000`,
});
