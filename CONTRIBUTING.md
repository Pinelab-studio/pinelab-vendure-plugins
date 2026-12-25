# Contributing to the Pinelab plugins

We welcome pull requests. Start with the [plugin philosophy](./PHILISOPHY.md) and [coding standards](./CODING_STANDARDS.md). Install dependencies with Yarn Classic at the repository root.

## Copy-in plugins

Create new plugins in `plugins/<name>/`. Use the [Node 24 test instructions](./CODING_STANDARDS.md#testing-copy-in-plugins) and run `yarn check:dependencies` and `yarn biome:check` from the root. These plugins are never published or versioned. Discuss substantial changes to an npm plugin before migrating it.

## Local development for existing npm plugins

1. Check out the repository.
2. `yarn` **in the root** of the project.
3. Go to the plugin you'd like to run. For example, `cd packages/vendure-plugin-stripe-webhook` and `yarn` again to install it's dependencies.
4. Run `yarn start` to start the plugin. This will start the plugin with a local SQLite database on localhost:3050.
5. Run `yarn test` to run the tests.
6. Run `yarn lint` to check the plugin with Biome. From the repository root, `yarn biome:check` checks all supported files, `yarn biome:fix` applies safe fixes, and `yarn biome:fix:unsafe` also applies unsafe fixes (review these carefully). Install the Biome VS Code extension (`biomejs.biome`) for editor integration. The pre-commit hook checks and safely fixes staged files only.

Biome respects Git ignore rules and skips unsupported formats, such as Markdown and YAML. There are no custom file exclusions. `useImportType` is disabled because NestJS relies on runtime imports for decorator metadata; Biome cannot safely distinguish these imports. Biome does not replace TypeScript builds or all type-aware ESLint checks.

## npm plugin development with the dashboard

1. In one terminal, run `yarn serve` (or `yarn start`) to start the Vendure server first.
2. In another terminal, run `yarn dev:dashboard` to start the dashboard in dev mode.
3. Go to `http://localhost:5173/dashboard` to view the dashboard.

If your dashboard keeps loading forever in the browser, you might need to access the dashboard in a private window.

## Creating a Pull Request

1. [Create a fork](https://docs.github.com/en/get-started/quickstart/fork-a-repo) of [this repository](https://github.com/Pinelab-studio/pinelab-vendure-plugins)
2. Checkout the `main` branch and make sure it's up to date with `git pull upstream main`
3. Create a feature branch `git checkout -b feat/example-feature`
4. Run the steps above, under "Local development", to start the plugin and test it.
5. Run the appropriate checks for your plugin before making changes.
6. Implement your changes and rerun the checks.
7. For npm releases only, describe your changes in the `CHANGELOG.md` of the plugin.
8. For npm releases only, update the version number in `package.json`.
9. Commit using the commandline, so that the staged-file Biome check is executed `git commit -a -m 'feat(stripe-subscription): implemented example stuff'`
10. Push the branch with `git push --set-upstream origin HEAD`
11. Create a Pull Request at https://github.com/Pinelab-studio/pinelab-vendure-plugins/pulls
