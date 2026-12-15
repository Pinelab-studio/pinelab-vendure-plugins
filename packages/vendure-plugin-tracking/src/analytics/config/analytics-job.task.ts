import { ScheduledTask } from '@vendure/core';
import type { AnalyticsJob } from '../../types';
import { AnalyticsJobRunner } from '../services/analytics-job-runner.service';

export function analyticsJobTask(job: AnalyticsJob): ScheduledTask {
  return new ScheduledTask({
    id: `tracking-analytics-${job.id}`,
    schedule: job.schedule,
    async execute({ injector }) {
      await injector.get(AnalyticsJobRunner).run(job);
    },
  });
}
