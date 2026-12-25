# Channel greeting

Adds a `greeting` query to the Vendure Shop API that greets customers from the default channel.

Copy this folder into `src/plugins/greeting/` in your Vendure project. Import `GreetingPlugin` from `./plugins/greeting/greeting.plugin` in `src/vendure-config.ts` and add it to `plugins: [GreetingPlugin]`. No options are required. Start the server and run `{ greeting }` against the Shop API. You own and maintain your copy.

Tested with Vendure 3.7.0 and Node 24. Use `@vendure/testing` 3.7.0, TypeScript 5.8 and `ts-node` 10.9 as development dependencies. Enable `experimentalDecorators`, `emitDecoratorMetadata` and `esModuleInterop` in your project's tsconfig. From this folder, run:

```sh
# CommonJS
node --require ts-node/register/transpile-only --test e2e.spec.ts

# ES modules
TS_NODE_COMPILER_OPTIONS='{"module":"ESNext"}' node --loader ts-node/esm/transpile-only --experimental-specifier-resolution=node --test e2e.spec.ts
```
