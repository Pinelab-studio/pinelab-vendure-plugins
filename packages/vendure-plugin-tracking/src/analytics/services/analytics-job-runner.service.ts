import { Injectable } from '@nestjs/common';
import { TransactionalConnection } from '@vendure/core';
import type {
  AnalyticsJob,
  AnalyticsJobGroup,
  AnalyticsJobStep,
} from '../../types';
import { AnalyticsJobCheckpoint } from '../entities/analytics-job-checkpoint.entity';

@Injectable()
export class AnalyticsJobRunner {
  constructor(private readonly connection: TransactionalConnection) {}

  async run(job: AnalyticsJob | AnalyticsJobGroup): Promise<void> {
    const runStartedAt = new Date()
      .toISOString()
      .slice(0, -1)
      .replace('T', ' ');
    for (const step of 'jobs' in job ? job.jobs : [job]) {
      await this.runStep(step, runStartedAt);
    }
  }

  private async runStep(
    job: AnalyticsJobStep,
    runStartedAt: string,
  ): Promise<void> {
    const db = this.connection.rawConnection;
    const setup = job.createOrUpdateSqlTable;
    for (const sql of typeof setup === 'string' ? [setup] : setup) {
      await db.query(sql);
    }

    await db.transaction(async (manager) => {
      const checkpoints = manager.getRepository(AnalyticsJobCheckpoint);
      const checkpoint = await checkpoints.findOneBy({ jobId: job.id });
      const [sql, parameters] = db.driver.escapeQueryWithParameters(
        job.transformSql,
        {
          lastSuccessfulRunStartedAt:
            checkpoint?.lastSuccessfulRunStartedAt ?? null,
          runStartedAt,
        },
        {},
      );
      await manager.query(sql, parameters);
      await checkpoints.save({
        jobId: job.id,
        lastSuccessfulRunStartedAt: runStartedAt,
      });
    });
  }
}
