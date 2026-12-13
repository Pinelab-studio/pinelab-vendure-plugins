import { request } from 'node:http';
import {
  AuthenticatedSession,
  Channel,
  DefaultLogger,
  LogLevel,
  mergeConfig,
  Order,
  Session,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { initialData } from '../../test/src/initial-data';
import { addItem } from '../../test/src/shop-utils';
import { TrackingPlugin } from '../src';
import { StorefrontEvent } from '../src/storefront-events/entities/storefront-event.entity';

const port = 3137;
const config = mergeConfig(testConfig, {
  apiOptions: { port },
  logger: new DefaultLogger({ level: LogLevel.Error }),
  plugins: [
    TrackingPlugin.init({
      storefrontEvents: {
        allowedEvents: {
          page_view: z.strictObject({
            slug: z.string(),
            productId: z.string().optional(),
            collectionId: z.string().optional(),
          }),
        },
      },
    }),
  ],
});
const storefrontOrigin = 'http://localhost:5173';
config.apiOptions.cors = { origin: [storefrontOrigin], credentials: true };
const { adminClient, server, shopClient } = createTestEnvironment(config);
const collectorUrl = `http://localhost:${port}/storefront-events`;

beforeAll(async () => {
  registerInitializer(
    'sqljs',
    new SqljsInitializer('__data__/storefront-events'),
  );
  await server.init({
    initialData,
    productsCsvPath: '../test/src/products-import.csv',
  });
  server.app.getHttpAdapter().getInstance().set('trust proxy', 'loopback');
}, 60000);

afterAll(() => server.destroy());
beforeEach(() => events().clear());

describe('Storefront events', () => {
  it('stores a guest batch with the resolved channel and language, without creating a session or cart', async () => {
    const token = 'outlet-storefront';
    await adminClient.asSuperAdmin();
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        code: 'outlet',
        token,
        defaultLanguageCode: 'en',
        availableLanguageCodes: ['en', 'nl'],
        defaultCurrencyCode: 'EUR',
        pricesIncludeTax: true,
        defaultTaxZoneId: 'T_1',
        defaultShippingZoneId: 'T_1',
      },
    });
    const db = server.app.get(TransactionalConnection).rawConnection;
    const channel = await db.getRepository(Channel).findOneByOrFail({ token });
    const sessionsBefore = await db.getRepository(Session).count();
    const ordersBefore = await db.getRepository(Order).count();

    const userAgent = 'StorefrontTest/'.repeat(40);
    const response = await postEvents(
      [
        pageView('shirt', { productId: 'T_1' }),
        pageView('hoodies', { collectionId: 'T_2' }),
      ],
      { 'User-Agent': userAgent, 'vendure-token': token },
      `${collectorUrl}?languageCode=nl`,
    );

    const responseBody = await response.text();
    expect(response.status, responseBody).toBe(204);
    expect(responseBody).toBe('');
    expect(response.headers.get('set-cookie')).toBeNull();
    const rows = await events().find({ order: { id: 'ASC' } });
    expect(rows).toMatchObject([
      {
        name: 'page_view',
        occurredAt: new Date('2025-03-01T11:00:00Z'),
        data: { slug: 'shirt', productId: 'T_1' },
        channelId: channel.id,
        languageCode: 'nl',
        sessionId: null,
        activeUserId: null,
        activeOrderId: null,
      },
      {
        name: 'page_view',
        data: { slug: 'hoodies', collectionId: 'T_2' },
        languageCode: 'nl',
      },
    ]);
    expect(rows.map((row) => row.userAgent)).toEqual([
      userAgent.slice(0, 512),
      userAgent.slice(0, 512),
    ]);
    expect(await db.getRepository(Session).count()).toBe(sessionsBefore);
    expect(await db.getRepository(Order).count()).toBe(ordersBefore);
  });

  it('links events to the existing Shop session, user and active cart', async () => {
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await addItem(shopClient, 'T_1', 1);
    const token = shopClient.getAuthToken();
    const session = await server.app
      .get(TransactionalConnection)
      .getRepository(AuthenticatedSession)
      .findOneOrFail({
        where: { token },
        relations: { user: true, activeOrder: true },
      });
    expect(session.activeOrder?.code).toBe(order.code);

    const response = await postEvents([pageView('/checkout')], {
      Authorization: `Bearer ${token}`,
    });

    expect(response.status).toBe(204);
    const [event] = await events().find();
    expect(event.sessionId).toBe(session.id);
    expect(event.languageCode).toBe('en');
    expect(event.activeUserId).toBe(session.user.id);
    expect(event.activeOrderId).toBe(session.activeOrder?.id);
  });

  it('stores null if there is no User-Agent header', async () => {
    const body = JSON.stringify({ events: [pageView('/shirts')] });
    const status = await new Promise((resolve, reject) => {
      const req = request(
        collectorUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      req.on('error', reject);
      req.end(body);
    });

    expect(status).toBe(204);
    expect(await events().find()).toMatchObject([{ userAgent: null }]);
  });

  it.each([
    ['unregistered event name', { ...pageView('/shirts'), name: 'toString' }],
    ['wrong event data', { ...pageView('/shirts'), data: { slug: 123 } }],
    [
      'nested event data',
      {
        ...pageView('/shirts'),
        data: { slug: { path: '/shirts' } },
      },
    ],
    [
      'missing timezone',
      { ...pageView('/shirts'), occurredAt: '2025-03-01T12:00:00' },
    ],
    [
      'context supplied by the caller',
      { ...pageView('/shirts'), userAgent: 'fake', activeUserId: 456 },
    ],
    [
      'language code supplied in the event',
      { ...pageView('/shirts'), languageCode: 'nl' },
    ],
  ])(
    'rejects a batch with %s and reports the invalid index',
    async (_label, invalidEvent) => {
      const response = await postEvents([pageView('/valid'), invalidEvent]);

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        statusCode: 422,
        index: 1,
      });
      expect(await events().count()).toBe(0);
    },
  );

  it('rejects more than 25 events without storing any', async () => {
    const response = await postEvents(
      Array.from({ length: 26 }, () => pageView('/shirts')),
    );

    expect(response.status).toBe(422);
    expect(await events().count()).toBe(0);
  });

  it.each([
    ['malformed JSON', 'application/json', '{"events":', 400],
    [
      'another content type',
      'text/plain',
      JSON.stringify({ events: [pageView('/shirts')] }),
      415,
    ],
    ['valid JSON of the wrong shape', 'application/json', 'null', 422],
  ])(
    'returns the correct status for %s',
    async (_label, contentType, body, status) => {
      const response = await fetch(collectorUrl, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
      });

      expect(response.status).toBe(status);
      expect(await events().count()).toBe(0);
    },
  );

  it('applies Vendure CORS to preflights and early rejections', async () => {
    const preflight = await fetch(collectorUrl, {
      method: 'OPTIONS',
      headers: {
        Origin: storefrontOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(preflight.ok).toBe(true);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(
      storefrontOrigin,
    );
    expect(preflight.headers.get('Access-Control-Allow-Credentials')).toBe(
      'true',
    );

    const invalid = await fetch(collectorUrl, {
      method: 'POST',
      headers: { Origin: storefrontOrigin, 'Content-Type': 'application/json' },
      body: '{',
    });
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get('Access-Control-Allow-Origin')).toBe(
      storefrontOrigin,
    );
  });

  it('rejects a request over 64 KiB, counting bytes rather than characters', async () => {
    const response = await postEvents([pageView('é'.repeat(33 * 1024))]);

    expect(response.status).toBe(413);
    expect(await events().count()).toBe(0);
  });

  it('rate limits the collector, but not other clients or the Shop API', async () => {
    const headers = { 'X-Forwarded-For': '192.0.2.1' };
    for (let i = 0; i < 60; i++) {
      const response = await postEvents([pageView('/shirts')], headers);
      expect(response.status).toBe(204);
    }

    const blocked = await postEvents([pageView('/shirts')], headers);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await events().count()).toBe(60);

    const anotherClient = await postEvents([pageView('/shirts')], {
      'X-Forwarded-For': '192.0.2.2',
    });
    expect(anotherClient.status).toBe(204);
    const shopResponse = await fetch(
      `http://localhost:${port}/${config.apiOptions.shopApiPath}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ query: '{ __typename }' }),
      },
    );
    expect(await shopResponse.json()).toMatchObject({
      data: { __typename: 'Query' },
    });
  });
});

const CREATE_CHANNEL = gql`
  mutation CreateChannel($input: CreateChannelInput!) {
    createChannel(input: $input) {
      ... on Channel {
        id
      }
    }
  }
`;

function events() {
  return server.app.get(TransactionalConnection).getRepository(StorefrontEvent);
}

function pageView(
  slug: string,
  id?: { productId: string } | { collectionId: string },
) {
  return {
    name: 'page_view',
    occurredAt: '2025-03-01T12:00:00+01:00',
    data: { slug, ...id },
  };
}

function postEvents(
  events: unknown[],
  headers?: Record<string, string>,
  url = collectorUrl,
) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ events }),
  });
}
