import path from 'node:path';
import {
  DefaultLogger,
  DefaultSearchPlugin,
  LogLevel,
  mergeConfig,
  VendureConfig,
} from '@vendure/core';
import { DashboardPlugin } from '@vendure/dashboard/plugin';
import { testConfig } from '@vendure/testing';
import { MolliePlugin } from '../src';

export function createConfig(vendureHost: string) {
  return mergeConfig(testConfig, {
    plugins: [
      ...testConfig.plugins,
      DefaultSearchPlugin,
      DashboardPlugin.init({
        route: 'dashboard',
        appDir: path.join(__dirname, '../dist/dashboard'),
      }),
      MolliePlugin.init({ vendureHost }),
    ],
    logger: new DefaultLogger({ level: LogLevel.Debug }),
    apiOptions: {
      adminApiPlayground: true,
      shopApiPlayground: true,
    },
    authOptions: {
      tokenMethod: ['cookie', 'bearer'],
    },
  });
}

export const config: VendureConfig = createConfig('http://localhost:3050');
