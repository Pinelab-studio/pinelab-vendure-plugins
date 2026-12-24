import {
  ConfigService,
  DefaultSchedulerPlugin,
  Injector,
  mergeConfig,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initialData } from '../../test/src/initial-data';
import { TrackingPlugin } from '../src';
import { StorefrontEvent } from '../src/storefront-events/entities/storefront-event.entity';

const { server } = createTestEnvironment(
  mergeConfig(testConfig, {
    apiOptions: { port: 3142 },
    plugins: [
      DefaultSchedulerPlugin.init(),
      TrackingPlugin.init({
        analyticsJobs: [
          {
            id: 'channel-count',
            schedule: '*/15 * * * *',
            createOrUpdateSqlTable:
              'CREATE TABLE IF NOT EXISTS analytics_channel_count (count int)',
            transformSql:
              'INSERT INTO analytics_channel_count SELECT COUNT(*) FROM channel',
          },
        ],
      }),
    ],
  }),
);

beforeAll(async () => {
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  await server.init({ initialData, customerCount: 0 });
}, 60000);

afterAll(() => server.destroy());

it('refreshes analytics without a storefront events table', async () => {
  const task = server.app
    .get(ConfigService)
    .schedulerOptions.tasks.find(
      ({ id }) => id === 'tracking-analytics-channel-count',
    );
  if (!task) {
    throw new Error('No analytics channel count task registered');
  }
  await task.execute(new Injector(server.app));

  const db = server.app.get(TransactionalConnection).rawConnection;
  expect(db.hasMetadata(StorefrontEvent)).toBe(false);
  expect(await db.query('SELECT count FROM analytics_channel_count')).toEqual([
    { count: 1 },
  ]);
});
