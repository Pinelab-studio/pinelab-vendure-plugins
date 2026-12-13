import { ScheduledTask } from '@vendure/core';
import { StorefrontEventsService } from '../services/storefront-events.service';

export function purgeStorefrontEventsTask(retentionDays = 365): ScheduledTask {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
    throw new Error(
      'TrackingPlugin: rawEventRetentionDays must be a positive integer',
    );
  }
  return new ScheduledTask({
    id: 'purge-storefront-events',
    description: 'Delete expired raw storefront events',
    schedule: (cron) => cron.everyDayAt(2, 0),
    async execute({ injector }) {
      return injector.get(StorefrontEventsService).purgeExpired(retentionDays);
    },
  });
}
