import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';
import { analyticsJobTask } from './analytics/config/analytics-job.task';
import { AnalyticsJobCheckpoint } from './analytics/entities/analytics-job-checkpoint.entity';
import { AnalyticsJobRunner } from './analytics/services/analytics-job-runner.service';
import { UTM_TRACKER_OPTIONS } from './constants';
import { StorefrontEventsController } from './storefront-events/api/storefront-events.controller';
import { storefrontEventsMiddleware } from './storefront-events/api/storefront-events.middleware';
import { purgeStorefrontEventsTask } from './storefront-events/config/purge-storefront-events.task';
import { STOREFRONT_EVENTS_OPTIONS } from './storefront-events/constants';
import { StorefrontEvent } from './storefront-events/entities/storefront-event.entity';
import { StorefrontEventsService } from './storefront-events/services/storefront-events.service';
import type { StorefrontEventsOptions } from './storefront-events/types';
import { TrackingPluginInitOptions } from './types';
import {
  adminApiExtensions,
  shopApiExtensions,
} from './utm/api/api-extensions';
import { UTMTrackerAdminResolver } from './utm/api/utm-tracker.admin-resolver';
import { UTMTrackerShopResolver } from './utm/api/utm-tracker.shop-resolver';
import { FirstClickAttribution } from './utm/config/first-click-attribution';
import { UtmOrderParameter } from './utm/entities/utm-order-parameter.entity';
import { UTMTrackerService } from './utm/services/utm-tracker.service';
import { UTMTrackerOptions } from './utm/types';

@VendurePlugin({
  imports: [PluginCommonModule],
  controllers: [StorefrontEventsController],
  providers: [
    {
      provide: STOREFRONT_EVENTS_OPTIONS,
      useFactory: () => TrackingPlugin.options.storefrontEvents,
    },
    StorefrontEventsService,
    {
      provide: UTM_TRACKER_OPTIONS,
      useFactory: () => TrackingPlugin.options.utm,
    },
    UTMTrackerService,
    AnalyticsJobRunner,
  ],
  configuration: (config) => {
    const options = TrackingPlugin.options.storefrontEvents;
    if (options) {
      if (!config.schedulerOptions) {
        throw new Error(
          'TrackingPlugin: storefront events require Vendure 3.3 or later',
        );
      }
      config.schedulerOptions.tasks.push(
        purgeStorefrontEventsTask(options.rawEventRetentionDays),
      );
      config.apiOptions.middleware.push(
        storefrontEventsMiddleware(config.apiOptions.cors),
      );
    }
    const jobs = TrackingPlugin.options.analyticsJobs;
    if (jobs?.length) {
      if (!config.schedulerOptions) {
        throw new Error(
          'TrackingPlugin: analytics jobs require Vendure 3.3 or later',
        );
      }
      config.schedulerOptions.tasks.push(...jobs.map(analyticsJobTask));
    }
    return config;
  },
  dashboard: './dashboard/index.tsx',
  compatibility: '^3.0.0',
  entities: () => [
    UtmOrderParameter,
    ...(TrackingPlugin.options.storefrontEvents ? [StorefrontEvent] : []),
    ...(TrackingPlugin.options.analyticsJobs?.length
      ? [AnalyticsJobCheckpoint]
      : []),
  ],
  shopApiExtensions: {
    schema: shopApiExtensions,
    resolvers: [UTMTrackerShopResolver],
  },
  adminApiExtensions: {
    schema: adminApiExtensions,
    resolvers: [UTMTrackerAdminResolver],
  },
})
export class TrackingPlugin {
  static options: {
    utm: UTMTrackerOptions;
    storefrontEvents?: StorefrontEventsOptions;
    analyticsJobs?: TrackingPluginInitOptions['analyticsJobs'];
  } = {
    utm: {
      attributionModel: new FirstClickAttribution(),
      maxParametersPerOrder: 5,
      maxAttributionAgeInDays: 30,
    },
  };

  /** Configures the Tracking plugin for the Vendure server and worker. */
  static init(options: TrackingPluginInitOptions): Type<TrackingPlugin> {
    const taskIds = new Set<string>();
    const checkpointIds = new Set<string>();
    for (const job of options.analyticsJobs ?? []) {
      addAnalyticsId(taskIds, job.id);
      const steps = 'jobs' in job ? job.jobs : [job];
      if (!steps.length) {
        throw new Error(
          `TrackingPlugin: analytics job group ${job.id} is empty`,
        );
      }
      for (const step of steps) {
        addAnalyticsId(checkpointIds, step.id);
      }
    }
    TrackingPlugin.options = {
      utm: {
        ...TrackingPlugin.options.utm,
        ...options.utm,
      },
      storefrontEvents: options.storefrontEvents,
      analyticsJobs: options.analyticsJobs,
    };
    return TrackingPlugin;
  }
}

function addAnalyticsId(ids: Set<string>, id: string): void {
  if (!/^[a-z0-9][a-z0-9_-]{0,235}$/.test(id)) {
    throw new Error(
      'TrackingPlugin: Invalid analytics job ID; use 1–236 lowercase ASCII letters, digits, hyphens, or underscores, starting with a letter or digit',
    );
  }
  if (ids.has(id)) {
    throw new Error(`TrackingPlugin: duplicate analytics job ID: ${id}`);
  }
  ids.add(id);
}
