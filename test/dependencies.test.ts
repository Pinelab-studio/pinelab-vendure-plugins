import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('only copy-in plugins are restricted to their folder, Node and Vendure project dependencies', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'plugin-deps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  cpSync('test/fixtures/greeting', join(root, 'plugins/greeting'), {
    recursive: true,
    filter: (path) => !path.endsWith('__data__'),
  });
  mkdirSync(join(root, 'packages/legacy'), { recursive: true });
  writeFileSync(join(root, 'helper.ts'), 'export type Shared = string;');
  writeFileSync(
    join(root, 'packages/legacy/index.ts'),
    "export * from '../../helper';",
  );
  const entry = join(root, 'plugins/greeting/index.ts');
  writeFileSync(entry, "export { GreetingPlugin } from './greeting.plugin';");
  const check = () =>
    spawnSync(
      resolve('node_modules/.bin/depcruise'),
      ['--config', resolve('.dependency-cruiser.cjs'), 'plugins', 'packages'],
      { cwd: root, encoding: 'utf8' },
    );
  const valid = check();
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  mkdirSync(join(root, 'plugins/other'));
  writeFileSync(
    join(root, 'plugins/other/index.ts'),
    'export type Other = number;',
  );
  writeFileSync(
    entry,
    `
    export * from '../other';
    import type { Shared } from '../../helper';
    import '../../packages/legacy';
    import 'dotenv';
    import '@vendure/testing';
  `,
  );
  const invalid = check();
  assert.notEqual(invalid.status, 0);
  for (const target of [
    'plugins/other',
    'helper.ts',
    'packages/legacy',
    'dotenv',
    '@vendure/testing',
  ]) {
    assert.ok(invalid.stdout.includes(target), invalid.stdout + invalid.stderr);
  }
});
