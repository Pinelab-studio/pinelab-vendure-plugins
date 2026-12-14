import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity()
export class AnalyticsJobCheckpoint {
  @PrimaryColumn({ type: 'varchar', length: 255 })
  jobId!: string;

  @Column({ type: 'varchar', length: 23 })
  lastSuccessfulRunStartedAt!: string;
}
