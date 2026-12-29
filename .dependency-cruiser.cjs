const framework = [
  '@vendure/(core|common|dashboard|asset-server-plugin|email-plugin|testing)',
  '@nestjs/(common|core|graphql|typeorm)',
  'graphql',
  'graphql-tag',
  'typeorm',
  'rxjs',
  'reflect-metadata',
  'react',
  'react-dom',
];

module.exports = {
  forbidden: [
    {
      name: 'self-contained-plugin',
      severity: 'error',
      from: { path: '^plugins/([^/]+)/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [
          '^plugins/$1/',
          `^node_modules/(${framework.join('|')})(/|$)`,
        ],
      },
    },
    {
      name: 'vendure-testing-only-in-tests',
      severity: 'error',
      from: {
        path: '^plugins/[^/]+/',
        pathNot: '^plugins/[^/]+/e2e\\.spec\\.ts$',
      },
      to: { path: '^node_modules/@vendure/testing/' },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    preserveSymlinks: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
    doNotFollow: { path: '^(?!plugins/)' },
  },
};
