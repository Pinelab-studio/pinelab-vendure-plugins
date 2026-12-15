import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { RequestContext, TransactionalConnection } from '@vendure/core';
import { LessThan } from 'typeorm';
import { z } from 'zod';
import { STOREFRONT_EVENTS_OPTIONS } from '../constants';
import { StorefrontEvent } from '../entities/storefront-event.entity';
import type { StorefrontEventsOptions } from '../types';

const flatDataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
const batchSchema = z.strictObject({
  events: z.array(z.unknown()).min(1).max(25),
});
const eventSchema = z.strictObject({
  name: z.string().min(1).max(255),
  occurredAt: z.iso
    .datetime({ offset: true })
    .transform((timestamp) => new Date(timestamp))
    .pipe(z.date()),
  data: flatDataSchema,
});
type InvalidBatch = { message: string; index?: number };
type ValidatedBatch =
  | { events: z.infer<typeof eventSchema>[] }
  | { error: InvalidBatch };

@Injectable()
export class StorefrontEventsService {
  private readonly schemas?: ReadonlyMap<string, z.ZodType>;

  constructor(
    private connection: TransactionalConnection,
    @Inject(STOREFRONT_EVENTS_OPTIONS)
    options: StorefrontEventsOptions | undefined,
  ) {
    if (options) {
      this.schemas = new Map(Object.entries(options.allowedEvents));
    }
  }

  async collect(ctx: RequestContext, body: unknown, userAgent?: string) {
    if (!this.schemas) {
      throw new NotFoundException();
    }
    const context = {
      channelId: ctx.channelId,
      languageCode: ctx.languageCode,
      sessionId: ctx.session?.id ?? null,
      activeUserId: ctx.activeUserId ?? null,
      activeOrderId: ctx.session?.activeOrderId ?? null,
      userAgent: userAgent?.slice(0, 512) ?? null,
    };
    const batch = await this.validateBatch(body, this.schemas);
    if ('error' in batch) {
      return batch.error;
    }
    await this.connection
      .getRepository(ctx, StorefrontEvent)
      .createQueryBuilder()
      .insert()
      .values(batch.events.map((event) => ({ ...event, ...context })))
      .updateEntity(false)
      .execute();
  }

  async purgeExpired(retentionDays: number) {
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
    const result = await this.connection
      .getRepository(StorefrontEvent)
      .delete({ createdAt: LessThan(cutoff) });
    return { deleted: result.affected ?? 0 };
  }

  private async validateBatch(
    body: unknown,
    schemas: ReadonlyMap<string, z.ZodType>,
  ): Promise<ValidatedBatch> {
    const batch = batchSchema.safeParse(body);
    if (!batch.success) {
      return {
        error: {
          message:
            'Expected a batch containing only an events array with 1 to 25 items',
        },
      };
    }
    const events: z.infer<typeof eventSchema>[] = [];
    for (const [index, input] of batch.data.events.entries()) {
      const event = eventSchema.safeParse(input);
      if (!event.success) {
        return { error: { message: 'Invalid storefront event', index } };
      }
      const { name, occurredAt, data } = event.data;
      const schema = schemas.get(name);
      if (!schema) {
        return { error: { message: 'Unknown storefront event name', index } };
      }
      const parsed = await schema.safeParseAsync(data);
      const validated = parsed.success
        ? flatDataSchema.safeParse(parsed.data)
        : undefined;
      if (!validated?.success) {
        return { error: { message: 'Invalid storefront event data', index } };
      }
      events.push({ name, occurredAt, data: validated.data });
    }
    return { events };
  }
}
