export type TrickleEvent = {
  readonly id: string;
  readonly path: 'landing' | 'old';
  readonly status: number;
  readonly ackedAt: number;
};

export type Trickle = {
  readonly useLanding: () => void;
  readonly stop: () => Promise<readonly TrickleEvent[]>;
};

const eventFor = (id: string) => ({
  timestamp: new Date().toISOString().slice(0, 19).replace('T', ' '),
  session_id: id,
  action: 'page_hit',
  version: '1',
  payload: JSON.stringify({
    pathname: `/${id}`,
    href: `https://www.arielperez.io/${id}`,
    'user-agent': 'rehearsal',
  }),
  tenant_id: '',
  domain: '',
});

export const startTrickle = ({
  host,
  token,
  perSecond,
}: {
  readonly host: string;
  readonly token: string;
  readonly perSecond: number;
}): Trickle => {
  const state = {
    path: 'old' as 'landing' | 'old',
    next: 0,
    sent: [] as TrickleEvent[],
    pending: [] as Promise<void>[],
  };
  const send = async (): Promise<void> => {
    const path = state.path;
    const id = `trickle-${path}-${state.next}`;
    state.next += 1;
    const datasource =
      path === 'old' ? 'analytics_events' : 'analytics_events_landing';
    try {
      const response = await fetch(
        `${host}/v0/events?name=${datasource}&wait=true`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(eventFor(id)),
        }
      );
      const body = await response.text();
      const quarantined = /"quarantined_rows":\s*[1-9]/.test(body);
      state.sent.push({
        id,
        path,
        status: response.ok && quarantined ? 422 : response.status,
        ackedAt: Date.now(),
      });
    } catch {
      state.sent.push({ id, path, status: 0, ackedAt: Date.now() });
    }
  };
  const timer = setInterval(() => {
    state.pending.push(send());
  }, 1000 / perSecond);
  return {
    useLanding: () => {
      state.path = 'landing';
    },
    stop: async () => {
      clearInterval(timer);
      await Promise.all(state.pending);
      return state.sent;
    },
  };
};
