import { Injectable } from '@nestjs/common';
import { TransactionalConnection } from '@vendure/core';
import type { AnalyticsJob } from '../../types';
import { AnalyticsJobCheckpoint } from '../entities/analytics-job-checkpoint.entity';

@Injectable()
export class AnalyticsJobRunner {
  constructor(private readonly connection: TransactionalConnection) {}

  async run(job: AnalyticsJob): Promise<void> {
    const runStartedAt = new Date()
      .toISOString()
      .slice(0, -1)
      .replace('T', ' ');
    const db = this.connection.rawConnection;
    await db.query(job.createOrUpdateSqlTable);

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
