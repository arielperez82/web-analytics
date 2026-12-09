import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, number | string | null>;

const SPELLINGS: Readonly<Record<string, number>> = {
  '/caf%C3%A9': 1,
  '/café': 2,
  '/a%25b': 3,
  '/a%b': 4,
  '/a+b': 5,
  '/a b': 6,
};

const PATHS = Object.keys(SPELLINGS);

const DECODED_UNION: Readonly<Record<string, number>> = {
  '/caf%C3%A9': 3,
  '/café': 3,
  '/a%25b': 7,
  '/a%b': 7,
  '/a+b': 5,
  '/a b': 6,
};

describe.concurrent(
  'a page whose stored path holds a percent or plus sign',
  () => {
    const env = inject('tinybird');

    const visit = (scope: Scope, pages: readonly string[]) => {
      const sessionId = crypto.randomUUID();
      return pages.map((pathname, index) =>
        createPageHitEvent({
          ...scope,
          pathname,
          sessionId,
          offsetSeconds: index * 10,
        })
      );
    };

    const seed = async (
      scope: Scope,
      around: (path: string) => readonly string[]
    ): Promise<void> => {
      await ingestEvents(
        env,
        PATHS.flatMap(path =>
          Array.from({ length: SPELLINGS[path] ?? 0 }, () =>
            visit(scope, around(path))
          ).flat()
        )
      );
      await waitForRow(
        () =>
          pipeRows<Row>(env, 'top_pages', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
          }),
        rows => PATHS.every(path => rows.some(row => row.pathname === path))
      );
    };

    const read = async (
      pipe: string,
      scope: Scope,
      params: Readonly<Record<string, string>>
    ): Promise<readonly Row[]> =>
      pipeRows<Row>(env, pipe, {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...params,
      });

    const byPath = async (
      reach: (path: string) => Promise<number>
    ): Promise<Record<string, number>> =>
      Object.fromEntries(
        await Promise.all(
          PATHS.map(async path => [path, await reach(path)] as const)
        )
      );

    it('page reaches the page spelled exactly as the Pages report lists it, given with ordinary URL encoding', async () => {
      const scope = createScope();
      await seed(scope, path => [path, '/after']);

      const sessions = await byPath(async path =>
        Number(
          (await read('visitor_counts', scope, { page: path }))[0]?.sessions
        )
      );

      expect(sessions).toEqual(SPELLINGS);
    });

    it.each(['entry_pages', 'exit_pages'])(
      '%s keeps the sessions that viewed the page spelled exactly as the Pages report lists it',
      async pipe => {
        const scope = createScope();
        await seed(scope, path => [path, '/after']);

        const sessions = await byPath(async path =>
          Number((await read(pipe, scope, { page: path }))[0]?.sessions ?? 0)
        );

        expect(sessions).toEqual(SPELLINGS);
      }
    );

    it.each([
      'next_pages',
      'previous_pages',
      'paths_to_page',
      'paths_from_page',
    ])(
      '%s follows the page spelled exactly as the Pages report lists it, given as pathname with ordinary URL encoding',
      async pipe => {
        const scope = createScope();
        await seed(scope, path => ['/before', path, '/after']);

        const sessions = await byPath(async path =>
          Number(
            (await read(pipe, scope, { pathname: path }))[0]?.sessions ?? 0
          )
        );

        expect(sessions).toEqual(SPELLINGS);
      }
    );

    it.each(['conversion_summary', 'conversion_paths', 'conversion_flows'])(
      '%s takes a goal_path holding a percent sign and, decoding paths as goals do, counts every spelling of that page',
      async pipe => {
        const scope = createScope();
        await seed(scope, path => ['/before', path]);

        const conversions = await byPath(async path =>
          Number(
            (await read(pipe, scope, { goal_path: path }))[0]?.conversions ?? 0
          )
        );

        expect(conversions).toEqual(DECODED_UNION);
      }
    );

    it('funnel takes a step path holding a percent sign and, decoding paths as steps do, counts every spelling of that page', async () => {
      const scope = createScope();
      await seed(scope, path => [path, '/after']);

      const started = await byPath(async path =>
        Number(
          (
            await read('funnel', scope, {
              steps: JSON.stringify([{ path }, { path: '/after' }]),
            })
          )[0]?.sessions ?? 0
        )
      );

      expect(started).toEqual(DECODED_UNION);
    });
  }
);
