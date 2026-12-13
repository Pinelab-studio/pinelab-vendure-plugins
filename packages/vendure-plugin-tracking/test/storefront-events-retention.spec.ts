import {
  ChannelService,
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
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { initialData } from '../../test/src/initial-data';
import { TrackingPlugin } from '../src';
import { StorefrontEvent } from '../src/storefront-events/entities/storefront-event.entity';

describe.each([
  {
    label: 'default retention',
    port: 3138,
    retentionDays: undefined,
    cutoff: '2025-01-15T12:00:00Z',
  },
  {
    label: '7-day retention',
    port: 3139,
    retentionDays: 7,
    cutoff: '2026-01-08T12:00:00Z',
  },
])('Storefront events with $label', ({ port, retentionDays, cutoff }) => {
  let environment: ReturnType<typeof createTestEnvironment>;

  beforeAll(async () => {
    registerInitializer(
      'sqljs',
      new SqljsInitializer(`__data__/storefront-events-retention-${port}`),
    );
    environment = createTestEnvironment(
      mergeConfig(testConfig, {
        apiOptions: { port },
        plugins: [
          DefaultSchedulerPlugin.init(),
          TrackingPlugin.init({
            storefrontEvents: {
              allowedEvents: {
                page_view: z.strictObject({ slug: z.string() }),
              },
              rawEventRetentionDays: retentionDays,
            },
          }),
        ],
      }),
    );
    await environment.server.init({ initialData, customerCount: 0 });
  }, 60000);

  afterAll(() => environment.server.destroy());

  it('purges events created strictly before the cutoff, regardless of client timestamps', async () => {
    const { app } = environment.server;
    const task = app
      .get(ConfigService)
      .schedulerOptions.tasks.find(
        ({ id }) => id === 'purge-storefront-events',
      );
    if (!task) {
      throw new Error('No storefront events retention task registered');
    }
    const events = app
      .get(TransactionalConnection)
      .getRepository(StorefrontEvent);
    const { id: channelId } = await app.get(ChannelService).getDefaultChannel();
    const cutoffTime = Date.parse(cutoff);
    const snapshot = {
      name: 'page_view',
      channelId,
      languageCode: LanguageCode.en,
      userAgent: 'StorefrontTest',
    };
    await events.insert([
      {
        ...snapshot,
        createdAt: new Date(cutoffTime - 1000),
        occurredAt: new Date('2027-01-01'),
        data: { slug: '/expired' },
      },
      {
        ...snapshot,
        createdAt: new Date(cutoffTime),
        occurredAt: new Date('2020-01-01'),
        data: { slug: '/boundary' },
      },
      {
        ...snapshot,
        createdAt: new Date(cutoffTime + 1000),
        occurredAt: new Date('2020-01-01'),
        data: { slug: '/retained' },
      },
    ]);

    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-01-15T12:00:00Z'));
    try {
      await task.execute(new Injector(app));
    } finally {
      clock.mockRestore();
    }

    expect((await events.find()).map(({ data }) => data.slug).sort()).toEqual([
      '/boundary',
      '/retained',
    ]);
  });
});

describe('Storefront events without opt-in', () => {
  const port = 3140;
  let environment: ReturnType<typeof createTestEnvironment>;

  beforeAll(async () => {
    registerInitializer(
      'sqljs',
      new SqljsInitializer('__data__/storefront-events-disabled'),
    );
    environment = createTestEnvironment(
      mergeConfig(testConfig, {
        apiOptions: { port },
        plugins: [TrackingPlugin.init({})],
      }),
    );
    await environment.server.init({ initialData, customerCount: 0 });
  }, 60000);

  afterAll(() => environment.server.destroy());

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
    const { app } = environment.server;
    expect(
      app
        .get(TransactionalConnection)
        .rawConnection.hasMetadata(StorefrontEvent),
    ).toBe(false);
    expect(
      app.get(ConfigService).schedulerOptions.tasks.map(({ id }) => id),
    ).not.toContain('purge-storefront-events');
  });
});
