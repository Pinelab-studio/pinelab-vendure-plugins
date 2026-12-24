import {
  DeepPartial,
  EntityId,
  ID,
  LanguageCode,
  VendureEntity,
} from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';
import type { StorefrontEventData } from '../types';

@Entity()
@Index('IDX_storefront_event_created_at', ['createdAt'])
export class StorefrontEvent extends VendureEntity {
  constructor(input?: DeepPartial<StorefrontEvent>) {
    super(input);
  }

  @Column({ length: 255 })
  name!: string;

  @Column()
  occurredAt!: Date;

  @Column({ type: 'simple-json' })
  data!: StorefrontEventData;

  @EntityId()
  channelId!: ID;

  @Column('varchar')
  languageCode!: LanguageCode;

  @EntityId({ nullable: true })
  sessionId!: ID | null;

  @EntityId({ nullable: true })
  activeUserId!: ID | null;

  @EntityId({ nullable: true })
  activeOrderId!: ID | null;

  @Column({ type: 'varchar', length: 512, nullable: true })
  userAgent!: string | null;
}
