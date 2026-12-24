# Vendure

## Use supported extension points

- Search Vendure’s documentation for existing configuration, strategies, services, plugins, and React dashboard components before building your own. Prefer the Vendure docs MCP (`mcp__vendure_docs__search_docs`); tell the user if it is unavailable. Prefer a supported option even if it does less, and surface any gap with the agreed requirements.
- Set configuration and strategies explicitly in `vendureConfig`. Don’t create a plugin just to inject them. Expose a strategy only when consumers have a concrete reason to vary behavior, such as how orders are formatted and sent to analytics.

## Keep each plugin together

- `api/` — GraphQL schema extensions (`api-extensions.ts`), resolvers, and controllers. Register resolvers in `resolvers`, not `providers`.
- `config/` — configuration and strategies used by `vendureConfig`, including promotions and shipping.
- `entities/` — TypeORM entities.
- `services/` — business logic in NestJS injectable services.
- `types.ts` — plugin options and shared types.
- `constants.ts` — injection tokens and logger context.
- `<plugin-name>.plugin.ts` — the `@VendurePlugin` entry point that registers the plugin’s pieces.

## Event handling and logging

- Incoming webhooks can arrive more than once. Processing the same delivery twice must not repeat its side effects.
- Don’t update order custom fields in an `OrderPlacedEvent` handler. Concurrent writes can leave the order active or unsettled.
- RxJS does not await a promise returned by a subscriber. Use a synchronous callback in `eventBus.ofType(...).subscribe(...)`; attach `.catch(...)` to asynchronous work inside it so failures are logged.
- Use Vendure’s `Logger` with the nearest `loggerCtx`. Include `order.code` for an order, or a useful identifier such as `product.id` or `variant.sku` for other entities. Include the error stack when logging a failure. Include channel token in log messages for multi-channel projects.

## Database migrations

- If the database schema changed (new entity, new column/field or removal) instruct the user to generate a migration file.
- Never run or generate any migrations yourself

## Test through the API

Apply the \[testing reference\]([testing.md](http://testing.md)). Prefer GraphQL queries and mutations; call a service directly when that makes a case clearer or isolates the intended behavior. Define GraphQL documents below the test cases using `gql` from `graphql-tag`, not template literals marked with `/* GraphQL */`.