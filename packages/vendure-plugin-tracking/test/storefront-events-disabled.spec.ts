import {
  ConfigService,
  mergeConfig,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initialData } from '../../test/src/initial-data';
import { TrackingPlugin } from '../src';
import { StorefrontEvent } from '../src/storefront-events/entities/storefront-event.entity';

describe('Storefront events without opt-in', () => {
  const port = 3140;
  const { server } = createTestEnvironment(
    mergeConfig(testConfig, {
      apiOptions: { port },
      plugins: [TrackingPlugin.init({})],
    }),
  );

  beforeAll(async () => {
    registerInitializer('sqljs', new SqljsInitializer('__data__'));
    await server.init({ initialData, customerCount: 0 });
  }, 60000);

  afterAll(() => server.destroy());

  it('returns 404 and does not need a storefront events table', async () => {
    const response = await fetch(`http://localhost:${port}/storefront-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            name: 'page_view',
            occurredAt: '2026-01-01T00:00:00Z',
            data: { slug: '/' },
          },
        ],
      }),
    });

    expect(response.status).toBe(404);
    expect(
      server.app
        .get(TransactionalConnection)
        .rawConnection.hasMetadata(StorefrontEvent),
    ).toBe(false);
    expect(
      server.app.get(ConfigService).schedulerOptions.tasks.map(({ id }) => id),
    ).not.toContain('purge-storefront-events');
  });

  it('does not register an analytics task or need a checkpoint table', async () => {
    const tasks = server.app.get(ConfigService).schedulerOptions.tasks;
    expect(tasks.some(({ id }) => id.startsWith('tracking-analytics-'))).toBe(
      false,
    );
    const db = server.app.get(TransactionalConnection).rawConnection;
    expect(
      await db.query(
        'SELECT name FROM sqlite_master WHERE type = ? AND name = ?',
        ['table', 'analytics_job_checkpoint'],
      ),
    ).toEqual([]);
  });
});
