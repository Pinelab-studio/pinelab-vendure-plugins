# Working on Pinelab plugins

Read [the philosophy](./PHILISOPHY.md), [coding standards](./CODING_STANDARDS.md) and [glossary](./GLOSSARY.md) before creating or modifying plugins. Follow the local `pl-best-practices` skill and the plugin's own `AGENTS.md`.

| Situation | Action |
| --- | --- |
| New plugin | Always create a copy-in plugin in `plugins/<name>/`. |
| Small fix to an npm plugin | Keep the existing `packages/` structure and release process. |
| Substantial change to an npm plugin | Propose migration and obtain confirmation before proceeding. |
| Change to a copy-in plugin | Follow the copy-in standards. Never publish or version it. |

## Commands

Use Yarn Classic. Install dependencies at the root with `yarn install --frozen-lockfile`. Run `yarn biome:check` and `yarn check:dependencies` there. Development dependencies belong in root `devDependencies`.

- **Copy-in:** use Node 24 and run the [Node test command](./CODING_STANDARDS.md#testing-copy-in-plugins) from the plugin folder. No workspace, package manifest, shared utilities or extra runtime dependencies.
- **npm:** run package-specific commands in `packages/<directory>/` (Yarn workspaces). Run `yarn generate` or `yarn codegen` before creating GraphQL types yourself, `yarn build` to build, `npx vite build` for React Dashboard, `yarn lint` and `yarn test` for checks. Package-specific runtime dependencies belong in the package's `dependencies`.
- **Documentation:** run `yarn install --frozen-lockfile`, `yarn test:docs` and `yarn build` in `docs-website/`.

## Migration and releases

Follow the [migration checklist](./CODING_STANDARDS.md#migration-checklist) in order: get confirmation, make the feature self-contained, verify an independent copy, then preserve its documentation URL and release history. Publishing a final npm patch and deprecating the package are separate, explicitly authorized operations. Do not trigger them as part of an edit.

When asked to bump an npm package, ask whether the increase is major, minor or patch and request a short description. Update that package's `package.json` and add the supplied changes as bullets in its `CHANGELOG.md`.
