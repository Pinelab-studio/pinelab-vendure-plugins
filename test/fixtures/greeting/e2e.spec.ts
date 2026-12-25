import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LanguageCode, mergeConfig } from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import gql from 'graphql-tag';
import { GreetingPlugin } from './greeting.plugin';

test('the copied plugin exposes a greeting through the Shop API', async (t) => {
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  const { server, shopClient } = createTestEnvironment(
    mergeConfig(testConfig, { plugins: [GreetingPlugin] }),
  );
  await server.init({
    initialData: {
      defaultLanguage: LanguageCode.en,
      defaultZone: 'Europe',
      countries: [{ name: 'Netherlands', code: 'NL', zone: 'Europe' }],
      taxRates: [{ name: 'Standard', percentage: 21 }],
      shippingMethods: [],
      paymentMethods: [],
      collections: [],
    },
  });
  t.after(() => server.destroy());
  const result = await shopClient.query<{ greeting: string }>(GREETING);
  assert.equal(result.greeting, 'Hello from __default_channel__!');
});

const GREETING = gql`
  query Greeting { greeting }
`;
