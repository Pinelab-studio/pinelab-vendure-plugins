import { Body, Controller, Headers, Post, Res } from '@nestjs/common';
import { Ctx, RequestContext } from '@vendure/core';
import type { Response } from 'express';
import { STOREFRONT_EVENTS_PATH } from '../constants';
import { StorefrontEventsService } from '../services/storefront-events.service';

@Controller(STOREFRONT_EVENTS_PATH)
export class StorefrontEventsController {
  constructor(private events: StorefrontEventsService) {}

  @Post()
  async collect(
    @Ctx() ctx: RequestContext,
    @Body() body: unknown,
    @Res() response: Response,
    @Headers('user-agent') userAgent?: string,
  ) {
    const error = await this.events.collect(ctx, body, userAgent);
    if (error) {
      response.status(422).json({ statusCode: 422, ...error });
      return;
    }
    response.status(204).end();
  }
}
