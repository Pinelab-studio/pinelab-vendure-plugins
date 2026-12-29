Register `GreetingPlugin` in your Vendure configuration as shown in the adjacent README. Start the Vendure server and query `{ greeting }` on the Shop API. To change the greeting, update the assertion in `e2e.spec.ts`, then the resolver in `greeting.plugin.ts`. Keep imports local or use Vendure project dependencies.

Use the Node 24 test command from the README in this folder with port 3050 free. Delete the local `__data__/` cache after changing initial data or the schema.

Fixed an issue? Please report it at https://github.com/Pinelab-studio/pinelab-vendure-plugins/issues so we can incorporate the fix into the original plugin.
