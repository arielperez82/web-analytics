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
  | { readonly kind: 'already-tenanted' }
  | { readonly kind: 'stamped'; readonly event: OldEvent }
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

export const restamp =
  ({ sites }: { readonly sites: readonly Site[] }) =>
  (event: OldEvent): Restamped => {
    if (event.tenant_id !== '') return { kind: 'already-tenanted' };
    const host = hostOf(event.payload);
    const site = sites.find(candidate => candidate.hosts.includes(host));
    return site === undefined
      ? { kind: 'unmatched', host }
      : {
          kind: 'stamped',
          event: { ...event, tenant_id: site.tenantId, domain: site.domain },
        };
  };

export type StoredRow = OldEvent & { readonly reception_timestamp: string };

export const toStoredRow = (event: OldEvent): StoredRow => ({
  ...event,
  reception_timestamp: `${event.timestamp}.000`,
});
