import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';

type StoredEvent = {
  readonly payload?: Readonly<Record<string, unknown>>;
};

export const startFakeIngestion = async (
  port: number
): Promise<{
  readonly events: () => readonly StoredEvent[];
  readonly stop: () => Promise<void>;
}> => {
  const received = new Map<number, StoredEvent>();
  const server = createServer((request, response) => {
    void json(request)
      .then((event: unknown) => {
        received.set(received.size, event as StoredEvent);
        response.writeHead(202).end('{}');
      })
      .catch(() => response.writeHead(400).end());
  });
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  return {
    events: () => [...received.values()],
    stop: () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
};
