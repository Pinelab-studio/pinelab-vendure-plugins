import path from 'node:path';
import { mergeConfig } from '@vendure/core';
import {
  testConfig as defaultTestConfig,
  registerInitializer,
  SqljsInitializer,
} from '@vendure/testing';

export const TEST_SETUP_TIMEOUT_MS = process.env.E2E_DEBUG
  ? 1800 * 1000
  : 120000;

registerInitializer(
  'sqljs',
  new SqljsInitializer(path.join(__dirname, '../__data__')),
);

export const testConfig = () =>
  mergeConfig(defaultTestConfig, { apiOptions: { port: 3051 } });
