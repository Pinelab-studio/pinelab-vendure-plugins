import { createHmac } from 'node:crypto';
import {
  ConfigService,
  DefaultSchedulerPlugin,
  Injector,
  LanguageCode,
  mergeConfig,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import type { SqljsDriver } from 'typeorm/driver/sqljs/SqljsDriver';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import { initialData } from '../../test/src/initial-data';
import { TrackingPlugin } from '../src';
import { AnalyticsJobCheckpoint } from '../src/analytics/entities/analytics-job-checkpoint.entity';
import { StorefrontEvent } from '../src/storefront-events/entities/storefront-event.entity';

const factsJob = {
  id: 'storefront-event-facts',
  schedule: '*/15 * * * *',
  createOrUpdateSqlTable: `CREATE TABLE IF NOT EXISTS analytics_storefront_events (
    event_key text PRIMARY KEY, event_name text NOT NULL, created_at datetime NOT NULL,
    page_slug text, product_id text, collection_id text, error_code text, error_operation text,
    session_key text, user_key text
  )`,
  transformSql: `INSERT INTO analytics_storefront_events
    SELECT keyed_hash(json_array('event', id)), name, createdAt,
      CASE WHEN name = 'page_view' THEN json_extract(data, '$.slug') END,
      CASE WHEN name = 'page_view' THEN json_extract(data, '$.productId') END,
      CASE WHEN name = 'page_view' THEN json_extract(data, '$.collectionId') END,
      CASE WHEN name = 'client_error' THEN json_extract(data, '$.code') END,
      CASE WHEN name = 'client_error' THEN json_extract(data, '$.operation') END,
      CASE WHEN sessionId IS NOT NULL THEN keyed_hash(json_array('session', channelId, sessionId)) END,
      CASE WHEN activeUserId IS NOT NULL THEN keyed_hash(json_array('user', channelId, activeUserId)) END
    FROM storefront_event
    WHERE (:lastSuccessfulRunStartedAt IS NULL
      OR createdAt >= strftime('%Y-%m-%d %H:%M:%f', :lastSuccessfulRunStartedAt, '-5 minutes'))
      AND createdAt < :runStartedAt
    ON CONFLICT(event_key) DO NOTHING`,
};

const auditJob = {
  id: 'window-audit',
  schedule: '*/15 * * * *',
  createOrUpdateSqlTable:
    'INSERT OR IGNORE INTO analytics_setup VALUES (finish_setup())',
  transformSql: `INSERT INTO analytics_windows (previous_start, run_start)
    VALUES (:lastSuccessfulRunStartedAt, :runStartedAt)`,
};

const nightlyGroup = {
  id: 'nightly-refresh',
  schedule: '0 1 * * *',
  timeout: 7_200_000,
  jobs: [
    {
      id: 'nightly-facts',
      createOrUpdateSqlTable: [
        'CREATE TABLE IF NOT EXISTS analytics_nightly_facts (run_start datetime PRIMARY KEY, previous_start datetime)',
        'CREATE TABLE IF NOT EXISTS analytics_nightly_seed (value integer PRIMARY KEY)',
        'INSERT OR IGNORE INTO analytics_nightly_seed VALUES (10)',
      ],
      transformSql: `INSERT INTO analytics_nightly_facts
        SELECT :runStartedAt, :lastSuccessfulRunStartedAt FROM analytics_nightly_seed`,
    },
    {
      id: 'nightly-summary',
      createOrUpdateSqlTable:
        'CREATE TABLE IF NOT EXISTS analytics_nightly_summary (run_start datetime PRIMARY KEY, previous_start datetime, fact_count integer)',
      transformSql: `INSERT INTO analytics_nightly_summary
        SELECT :runStartedAt, :lastSuccessfulRunStartedAt, COUNT(*) FROM analytics_nightly_facts`,
    },
  ],
};

const incrementalGroup = {
  id: 'incremental-refresh',
  schedule: '0 1 * * *',
  jobs: [
    {
      id: 'incremental-facts',
      createOrUpdateSqlTable: [
        'CREATE TABLE IF NOT EXISTS analytics_incremental_facts (created_at datetime PRIMARY KEY)',
        'SELECT finish_setup()',
      ],
      transformSql: `INSERT INTO analytics_incremental_facts
        SELECT created_at FROM analytics_incremental_source
        WHERE (:lastSuccessfulRunStartedAt IS NULL OR created_at >= :lastSuccessfulRunStartedAt)
          AND created_at < :runStartedAt`,
    },
    {
      id: 'incremental-summary',
      createOrUpdateSqlTable:
        'CREATE TABLE IF NOT EXISTS analytics_incremental_summary (created_at datetime PRIMARY KEY)',
      transformSql: `INSERT INTO analytics_incremental_summary
        SELECT created_at FROM analytics_incremental_facts
        WHERE (:lastSuccessfulRunStartedAt IS NULL OR created_at >= :lastSuccessfulRunStartedAt)
          AND created_at < :runStartedAt`,
    },
  ],
};

const { server } = createTestEnvironment(
  mergeConfig(testConfig, {
    apiOptions: { port: 3141 },
    plugins: [
      DefaultSchedulerPlugin.init(),
      TrackingPlugin.init({
        analyticsJobs: [factsJob, auditJob, nightlyGroup, incrementalGroup],
        storefrontEvents: {
          allowedEvents: { page_view: z.object({ slug: z.string() }) },
        },
      }),
    ],
  }),
);

beforeAll(async () => {
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  await server.init({ initialData, customerCount: 0 });
  const sqlite = (db().driver as SqljsDriver).databaseConnection;
  sqlite.create_function('keyed_hash', (value: string) =>
    createHmac('sha256', 'sqljs-test-key').update(value).digest('hex'),
  );
  sqlite.create_function('finish_setup', () => {
    vi.setSystemTime(Date.now() + 10_000);
    return 'ready';
  });
}, 60000);

beforeEach(async () => {
  await db().getRepository(StorefrontEvent).clear();
  await db().getRepository(AnalyticsJobCheckpoint).clear();
  await db().query('DROP TRIGGER IF EXISTS reject_checkpoint');
  await db().query('DROP TABLE IF EXISTS analytics_storefront_events');
  await db().query('DROP TABLE IF EXISTS analytics_setup');
  await db().query('DROP TABLE IF EXISTS analytics_windows');
  await db().query('DROP TABLE IF EXISTS analytics_nightly_summary');
  await db().query('DROP TABLE IF EXISTS analytics_nightly_facts');
  await db().query('DROP TABLE IF EXISTS analytics_nightly_seed');
  await db().query('CREATE TABLE analytics_setup (state text PRIMARY KEY)');
  await db().query(
    'CREATE TABLE analytics_windows (previous_start datetime, run_start datetime PRIMARY KEY)',
  );
});

afterEach(() => vi.useRealTimers());
afterAll(() => server.destroy());

it('pseudonymizes events and includes late commits once when refresh windows overlap', async () => {
  const events = db().getRepository(StorefrontEvent);
  const snapshot = {
    channelId: 1,
    languageCode: LanguageCode.en,
    userAgent: 'Raw customer user agent',
    activeOrderId: 31,
    sessionId: 10,
    activeUserId: 20,
  };
  const firstStart = '2026-01-15T12:00:00.125Z';
  await events.insert([
    {
      ...snapshot,
      name: 'page_view',
      createdAt: new Date('2026-01-15T11:59:00Z'),
      occurredAt: new Date('2027-01-01'),
      data: { slug: 'shirt', productId: '42' },
    },
    {
      ...snapshot,
      name: 'page_view',
      createdAt: new Date('2026-01-15T11:59:30Z'),
      occurredAt: new Date('2027-01-01'),
      data: { slug: 'shirts', collectionId: '7' },
    },
    {
      ...snapshot,
      name: 'client_error',
      sessionId: 11,
      createdAt: new Date(firstStart),
      occurredAt: new Date('2020-01-01'),
      data: { code: 'CHECKOUT_REQUEST_FAILED', operation: 'checkout' },
    },
    {
      ...snapshot,
      name: 'page_view',
      sessionId: null,
      activeUserId: null,
      createdAt: new Date('2026-01-15T12:01:00Z'),
      occurredAt: new Date('2020-01-01'),
      data: { slug: 'home' },
    },
  ]);

  await run(factsJob.id, firstStart);
  expect(await facts()).toHaveLength(2);

  await events.insert({
    ...snapshot,
    name: 'page_view',
    createdAt: new Date('2026-01-15T11:59:45Z'),
    occurredAt: new Date('2026-01-15T12:01:00Z'),
    data: { slug: 'late' },
  });
  await run(factsJob.id, '2026-01-15T12:15:00Z');

  const rows = await facts();
  expect(rows).toEqual([
    {
      event_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      event_name: 'page_view',
      created_at: '2026-01-15 11:59:00.000',
      page_slug: 'shirt',
      product_id: '42',
      collection_id: null,
      error_code: null,
      error_operation: null,
      session_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      user_key: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
    {
      ...rows[0],
      event_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      created_at: '2026-01-15 11:59:30.000',
      page_slug: 'shirts',
      product_id: null,
      collection_id: '7',
    },
    {
      ...rows[0],
      event_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      created_at: '2026-01-15 11:59:45.000',
      page_slug: 'late',
      product_id: null,
    },
    {
      ...rows[0],
      event_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      event_name: 'client_error',
      created_at: '2026-01-15 12:00:00.125',
      page_slug: null,
      product_id: null,
      error_code: 'CHECKOUT_REQUEST_FAILED',
      error_operation: 'checkout',
      session_key: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
    {
      ...rows[0],
      event_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      created_at: '2026-01-15 12:01:00.000',
      page_slug: 'home',
      product_id: null,
      session_key: null,
      user_key: null,
    },
  ]);
  expect(new Set(rows.map(({ event_key }) => event_key)).size).toBe(5);
  expect(rows[3].session_key).not.toBe(rows[0].session_key);
});

it('repeats setup before refreshing, and a setup failure does not consume the window', async () => {
  await run(auditJob.id, '2026-01-15T12:00:00Z');
  expect(await db().query('SELECT * FROM analytics_setup')).toEqual([
    { state: 'ready' },
  ]);

  await db().query('DROP TABLE analytics_setup');
  await expect(run(auditJob.id, '2026-01-15T12:15:00Z')).rejects.toThrow(
    'no such table: analytics_setup',
  );
  expect(await windows()).toEqual([
    { previous_start: null, run_start: '2026-01-15 12:00:00.000' },
  ]);

  await db().query('CREATE TABLE analytics_setup (state text PRIMARY KEY)');
  await run(auditJob.id, '2026-01-15T12:30:00Z');
  expect(await db().query('SELECT * FROM analytics_setup')).toEqual([
    { state: 'ready' },
  ]);
  expect(await windows()).toEqual([
    { previous_start: null, run_start: '2026-01-15 12:00:00.000' },
    {
      previous_start: '2026-01-15 12:00:00.000',
      run_start: '2026-01-15 12:30:00.000',
    },
  ]);
});

it('rolls back target writes when the checkpoint write fails, but retains setup', async () => {
  await run(auditJob.id, '2026-01-15T12:00:00Z');
  await db().query('DELETE FROM analytics_setup');
  await db().query(`CREATE TRIGGER reject_checkpoint BEFORE UPDATE ON analytics_job_checkpoint
    WHEN EXISTS (SELECT 1 FROM analytics_windows WHERE run_start = NEW.lastSuccessfulRunStartedAt)
    BEGIN SELECT RAISE(ABORT, 'checkpoint write rejected'); END`);

  await expect(run(auditJob.id, '2026-01-15T12:15:00Z')).rejects.toThrow(
    'checkpoint write rejected',
  );
  expect(await db().query('SELECT * FROM analytics_setup')).toEqual([
    { state: 'ready' },
  ]);
  expect(await windows()).toEqual([
    { previous_start: null, run_start: '2026-01-15 12:00:00.000' },
  ]);

  await db().query('DROP TRIGGER reject_checkpoint');
  await run(auditJob.id, '2026-01-15T12:30:00Z');
  expect(await windows()).toEqual([
    { previous_start: null, run_start: '2026-01-15 12:00:00.000' },
    {
      previous_start: '2026-01-15 12:00:00.000',
      run_start: '2026-01-15 12:30:00.000',
    },
  ]);
});

it('advances the checkpoint after a zero-row refresh without advancing other jobs', async () => {
  await run(factsJob.id, '2026-01-15T12:00:00Z');
  expect(await facts()).toEqual([]);

  await run(auditJob.id, '2026-01-15T12:15:00Z');
  expect(await windows()).toEqual([
    { previous_start: null, run_start: '2026-01-15 12:15:00.000' },
  ]);

  const event = {
    channelId: 1,
    languageCode: LanguageCode.en,
    name: 'page_view',
    occurredAt: new Date('2026-01-15T12:00:00Z'),
  };
  await db()
    .getRepository(StorefrontEvent)
    .insert([
      {
        ...event,
        createdAt: new Date('2026-01-15T11:54:59.999Z'),
        data: { slug: 'before-lookback' },
      },
      {
        ...event,
        createdAt: new Date('2026-01-15T11:55:00Z'),
        data: { slug: 'at-lookback-boundary' },
      },
    ]);

  await run(factsJob.id, '2026-01-15T12:30:00Z');
  expect((await facts()).map(({ page_slug }) => page_slug)).toEqual([
    'at-lookback-boundary',
  ]);
});

it('registers one scheduled task that runs multiple setup queries and refreshes the group in order', async () => {
  await run('nightly-refresh', '2026-01-15T01:00:00Z');
  expect(await db().query('SELECT * FROM analytics_nightly_summary')).toEqual([
    {
      run_start: '2026-01-15 01:00:00.000',
      previous_start: null,
      fact_count: 1,
    },
  ]);
  const taskIds = server.app
    .get(ConfigService)
    .schedulerOptions.tasks.map(({ id }) => id);
  expect(
    taskIds.filter((id) => id.startsWith('tracking-analytics-nightly-')),
  ).toEqual(['tracking-analytics-nightly-refresh']);
});

it('overrides the timeout only for the configured group task', () => {
  const tasks = server.app.get(ConfigService).schedulerOptions.tasks;
  expect(
    tasks
      .filter(
        ({ id, options }) =>
          id.startsWith('tracking-analytics-') && options.timeout !== undefined,
      )
      .map(({ id, options }) => [id, options.timeout]),
  ).toEqual([['tracking-analytics-nightly-refresh', 7_200_000]]);
});

it('includes rows that arrive between step starts in both incremental outputs', async () => {
  await db().query(
    'CREATE TABLE analytics_incremental_source (created_at datetime PRIMARY KEY)',
  );
  await run(incrementalGroup.id, '2026-01-15T01:00:00Z');
  const row = { created_at: '2026-01-15 01:00:05.000' };
  await db().query('INSERT INTO analytics_incremental_source VALUES (?)', [
    row.created_at,
  ]);
  await run(incrementalGroup.id, '2026-01-16T01:00:00Z');

  expect(await db().query('SELECT * FROM analytics_incremental_facts')).toEqual(
    [row],
  );
  expect(
    await db().query('SELECT * FROM analytics_incremental_summary'),
  ).toEqual([row]);
});

it('stops at a failed setup statement without undoing earlier setup or running later steps', async () => {
  await db().query(
    'CREATE TABLE analytics_nightly_seed (value integer, extra integer)',
  );
  await expect(run(nightlyGroup.id, '2026-01-15T01:00:00Z')).rejects.toThrow(
    'has 2 columns but 1 values were supplied',
  );
  expect(await db().query('SELECT * FROM analytics_nightly_facts')).toEqual([]);
  await expect(
    db().query('SELECT * FROM analytics_nightly_summary'),
  ).rejects.toThrow('no such table');

  await db().query('DROP TABLE analytics_nightly_seed');
  await run(nightlyGroup.id, '2026-01-15T01:15:00Z');
  expect(await db().query('SELECT * FROM analytics_nightly_summary')).toEqual([
    {
      run_start: '2026-01-15 01:15:00.000',
      previous_start: null,
      fact_count: 1,
    },
  ]);
});

it('keeps earlier steps committed and retries each step from its own checkpoint', async () => {
  await run(nightlyGroup.id, '2026-01-15T01:00:00Z');
  await db().query(`CREATE TRIGGER reject_nightly_summary BEFORE INSERT ON analytics_nightly_summary
    BEGIN SELECT RAISE(ABORT, 'summary rejected'); END`);
  await expect(run(nightlyGroup.id, '2026-01-16T01:00:00Z')).rejects.toThrow(
    'summary rejected',
  );
  expect(
    await db().query('SELECT COUNT(*) AS count FROM analytics_nightly_facts'),
  ).toEqual([{ count: 2 }]);
  expect(
    await db().query('SELECT COUNT(*) AS count FROM analytics_nightly_summary'),
  ).toEqual([{ count: 1 }]);

  await db().query('DROP TRIGGER reject_nightly_summary');
  await run(nightlyGroup.id, '2026-01-17T01:00:00Z');
  expect(
    await db().query(
      'SELECT previous_start FROM analytics_nightly_facts ORDER BY run_start DESC LIMIT 1',
    ),
  ).toEqual([{ previous_start: '2026-01-16 01:00:00.000' }]);
  expect(
    await db().query(
      'SELECT previous_start, fact_count FROM analytics_nightly_summary ORDER BY run_start DESC LIMIT 1',
    ),
  ).toEqual([{ previous_start: '2026-01-15 01:00:00.000', fact_count: 3 }]);
});

it('rejects duplicate configured analytics job IDs', () => {
  expect(() =>
    TrackingPlugin.init({
      analyticsJobs: [factsJob, { ...auditJob, id: factsJob.id }],
    }),
  ).toThrow(`duplicate analytics job ID: ${factsJob.id}`);
});

it('rejects grouped steps that would share a checkpoint with another job', () => {
  expect(() =>
    TrackingPlugin.init({
      analyticsJobs: [factsJob, { ...nightlyGroup, jobs: [factsJob] }],
    }),
  ).toThrow(`duplicate analytics job ID: ${factsJob.id}`);
});

it('rejects groups without any jobs', () => {
  expect(() =>
    TrackingPlugin.init({
      analyticsJobs: [{ ...nightlyGroup, jobs: [] }],
    }),
  ).toThrow('analytics job group nightly-refresh is empty');
});

it.each(['Window-Audit', 'window audit', 'x'.repeat(237)])(
  'rejects analytics job IDs that cannot be used portably as task IDs: %s',
  (id) => {
    expect(() =>
      TrackingPlugin.init({ analyticsJobs: [{ ...auditJob, id }] }),
    ).toThrow('Invalid analytics job ID');
  },
);

function db() {
  return server.app.get(TransactionalConnection).rawConnection;
}

function facts(): Promise<Record<string, string | null>[]> {
  return db().query(
    'SELECT * FROM analytics_storefront_events ORDER BY created_at',
  );
}

function windows(): Promise<
  { previous_start: string | null; run_start: string }[]
> {
  return db().query('SELECT * FROM analytics_windows ORDER BY run_start');
}

async function run(id: string, start: string) {
  const task = server.app
    .get(ConfigService)
    .schedulerOptions.tasks.find(
      ({ id: taskId }) => taskId === `tracking-analytics-${id}`,
    );
  if (!task) {
    throw new Error(`No tracking analytics task registered for ${id}`);
  }
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(start));
  return task.execute(new Injector(server.app));
}
