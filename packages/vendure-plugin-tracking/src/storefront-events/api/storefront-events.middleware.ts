import type { ApiOptions, Middleware } from '@vendure/core';
import cors from 'cors';
import {
  type ErrorRequestHandler,
  json,
  type RequestHandler,
  Router,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { STOREFRONT_EVENTS_PATH } from '../constants';

export function storefrontEventsMiddleware(
  corsOptions: ApiOptions['cors'],
): Middleware {
  const router = Router();
  if (corsOptions) {
    router.all('/', cors(corsOptions === true ? undefined : corsOptions));
  }
  router.post(
    '/',
    rateLimit({
      limit: 60,
      windowMs: 60_000,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        statusCode: 429,
        message: 'Too many storefront event requests',
      },
    }),
    requireJson,
    json({ limit: 64 * 1024, strict: false, inflate: false }),
  );
  router.use(handleBodyError);
  return { route: STOREFRONT_EVENTS_PATH, handler: router, beforeListen: true };
}

const requireJson: RequestHandler = (request, response, next) => {
  const contentType = request.headers['content-type']
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    response
      .status(415)
      .json({ statusCode: 415, message: 'Expected application/json' });
    return;
  }
  next();
};

const bodyErrorMessages = new Map([
  [400, 'Malformed JSON request'],
  [413, 'Request exceeds 64 KiB'],
  [415, 'Unsupported request encoding'],
]);

const handleBodyError: ErrorRequestHandler = (
  error,
  _request,
  response,
  next,
) => {
  const status: number = error?.status;
  const message = bodyErrorMessages.get(status);
  if (message === undefined) {
    next(error);
    return;
  }
  response.status(status).json({ statusCode: status, message });
};
