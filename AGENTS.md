## Commands

- All command should be run in a subfolders package: `packages/vendure-plugin-<name>`, because this is a monorepo with independent plugins.
- `yarn generate` or `yarn codegen` generates the GraphQL schema and API for a plugin. Use this before creating any types yourself.
- `yarn build` builds a plugin.
- `npx vite build` builds the React Dashboard for a plugin.
- `yarn lint` lints the plugin.
- `yarn test` runs the tests, including e2e tests which might take a few minutes.

## General

- Read and apply [Pinelab Plugin Philosophy](./PHILISOPHY.md) before designing, planning, or architecting new plugins.
- Always read [Pinelab Coding Best Practices](https://plugins.pinelab.studio/best-practices.md) when writing code.
- This is a monorepo managed with Yarn workspaces (`packages/*`). Each plugin lives under `packages/vendure-plugin-<name>`.
- Any dev dependencies should be installed in the root `package.json` under `devDependencies`. Any plugin-specific dependencies should be installed in the plugin's `package.json` under `dependencies`.

## Versioning

- When asked to bump the version of a package:
  - Ask the developer whether this is a major, minor or patch version increase.
  - Increase the version number in the package's `package.json` file.
  - Ask the developer for a short description of the changes and add those as bullet points in the package's `CHANGELOG.md` file.
