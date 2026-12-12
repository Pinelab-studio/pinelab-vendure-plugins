import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';
import { UTM_TRACKER_OPTIONS } from './constants';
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
  providers: [
    {
      provide: UTM_TRACKER_OPTIONS,
      useFactory: () => TrackingPlugin.options.utm,
    },
    UTMTrackerService,
  ],
  dashboard: './dashboard/index.tsx',
  compatibility: '^3.0.0',
  entities: [UtmOrderParameter],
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
  static options: { utm: UTMTrackerOptions } = {
    utm: {
      attributionModel: new FirstClickAttribution(),
      maxParametersPerOrder: 5,
      maxAttributionAgeInDays: 30,
    },
  };

  static init(options: TrackingPluginInitOptions): Type<TrackingPlugin> {
    TrackingPlugin.options = {
      utm: {
        ...TrackingPlugin.options.utm,
        ...options.utm,
      },
    };
    return TrackingPlugin;
  }
}
