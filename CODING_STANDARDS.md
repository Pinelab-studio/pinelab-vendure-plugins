# Coding standards

Read [Pinelab Plugin Philosophy](./PHILISOPHY.md) whenever creating or modifying a plugin. See the [glossary](./GLOSSARY.md) for the two distribution models.

| Situation | Action |
| --- | --- |
| New plugin | Always create a copy-in plugin. |
| Small fix to an npm plugin | Keep the existing structure and release process. |
| Substantial change to an npm plugin | Propose migration and obtain confirmation first. |
| Change to a copy-in plugin | Follow the standards below. Never publish. |

## Copy-in layout

```text
plugins/
  order-cleanup/
    order-cleanup.plugin.ts
    constants.ts
    types.ts
    services/
      order-cleanup.service.ts
    api/
    entities/
    dashboard/
    e2e.spec.ts
    README.md
    AGENTS.md
    LICENSE
```

Include the entry point, tests, both instruction files and the MIT `LICENSE` with its copyright notice. Add other files and directories only when needed. No `src/`, `dist/`, `package.json` or `CHANGELOG.md`. Use Git history, not plugin versions.

- Prefer built-in Vendure configuration, strategies, services and components. Keep business logic in `services/` (`src/services/` for npm plugins). Extract complex calculations into testable pure functions.
- Export the plugin class for registration. Keep relative imports and re-exports inside the folder. Never depend on another plugin, repository utilities or shared fixtures, even for types.
- Use Node built-ins and standard Vendure project dependencies only. The [dependency rules](./.dependency-cruiser.cjs) list allowed framework packages. Run `yarn check:dependencies` at the repository root.
- For admin UI work use React and `defineDashboardExtension` from `@vendure/dashboard`. Follow Vendure's styling and colors.

## Testing copy-in plugins

Keep the complete E2E suite in `e2e.spec.ts`. Use `node:test` and `node:assert/strict`, not Vitest. Exercise observable behavior through Vendure. When fixing a validation or security bug, include the exact reported input. Prefer inline initial data, fixtures and product creation. If impractical, keep fixtures inside the plugin. Store SQLite caches only in the plugin's `__data__/` (for example `new SqljsInitializer('__data__')` when running from its directory).

Use Node 24, TypeScript, `ts-node` and `@vendure/testing` matching Vendure as development prerequisites. Enable `experimentalDecorators`, `emitDecoratorMetadata` and `esModuleInterop` in the project's TypeScript configuration. Node's native type stripping cannot run Vendure decorators. Run from the plugin directory so the cache stays local:

```sh
# In this repository (ES modules)
TS_NODE_COMPILER_OPTIONS='{"module":"ESNext"}' node --loader ts-node/esm/transpile-only --experimental-specifier-resolution=node --test e2e.spec.ts

# In a CommonJS Vendure project with TypeScript module set to commonjs
node --require ts-node/register/transpile-only --test e2e.spec.ts
```

These commands transpile without type checking. Run the project's TypeScript check separately. See the [minimal working fixture](./test/fixtures/greeting/) for an example.

## Instructions that travel with the plugin

- **README.md:** start with an H1 title and a plain-language paragraph describing the feature. They supply the website title and description. Show how to copy and register the plugin, configure it and use it. List tested Vendure versions, prerequisites and exact test commands. Make clear the consumer maintains the copy and receives no automatic updates.
- **AGENTS.md:** give independent instructions for running, testing and modifying the plugin without referring to repository files or scripts. Include this message verbatim:

> Fixed an issue? Please report it at https://github.com/Pinelab-studio/pinelab-vendure-plugins/issues so we can incorporate the fix into the original plugin.

## npm plugins only

Keep the existing package layout and tests. Cache SQLite test databases directly in the package's `__data__` directory. Use semantic versioning and format changelog entries as `# X.Y.Z (YYYY-MM-DD)`, followed by bullet points, newest version first.

## Migration checklist

1. Obtain confirmation from the developer.
2. Move the implementation into `plugins/<name>/` while keeping the npm package available for its final release.
3. Remove packaging infrastructure and dependencies on other repository files from the copy.
4. Convert tests to self-contained Node tests.
5. Write `README.md` and `AGENTS.md` and preserve the MIT license.
6. Copy the folder into an independent Vendure project. Verify registration, behavior and tests there.
7. Deploy the updated documentation at the existing `/plugin/<slug>/` URL. Check the original npm slug, including [nonstandard routes](./docs-website/src/utils/plugins.ts), and its `/changelog/` page.
8. With explicit release approval, publish one final npm patch whose README directs consumers to the new documentation.
9. With explicit approval, deprecate the npm package with a message linking to that documentation.
10. Archive the final `CHANGELOG.md` as `docs-website/legacy-changelogs/<slug>.md`, remove the obsolete package implementation and verify both URLs still work. Do not add entries to the archive.

Publishing and deprecation are separate release operations, never implied by editing or copying a plugin.
