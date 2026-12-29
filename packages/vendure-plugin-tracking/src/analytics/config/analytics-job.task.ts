import { ScheduledTask } from '@vendure/core';
import type { AnalyticsJob, AnalyticsJobGroup } from '../../types';
import { AnalyticsJobRunner } from '../services/analytics-job-runner.service';

export function analyticsJobTask(
  job: AnalyticsJob | AnalyticsJobGroup,
): ScheduledTask {
  return new ScheduledTask({
    id: `tracking-analytics-${job.id}`,
    schedule: job.schedule,
    timeout: 'jobs' in job ? job.timeout : undefined,
    async execute({ injector }) {
      await injector.get(AnalyticsJobRunner).run(job);
    },
  });
}
