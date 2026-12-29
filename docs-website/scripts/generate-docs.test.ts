import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { generatePluginDocs } from './generate-docs.ts';

test('a README alone supplies a searchable copy-in page without npm metadata', async (t) => {
  const { root, output } = await fixture(t);
  await addCopy(root, 'greeting');
  await generatePluginDocs(root, output);
  const page = await readFile(
    new URL('vendure-plugin-greeting/index.md', output),
    'utf8',
  );
  assert.match(page, /title: "Greeting"/);
  assert.match(page, /description: "Greets customers\."/);
  assert.match(
    page,
    /pluginReadmeUrl: .*\/blob\/main\/plugins\/greeting\/README.md/,
  );
  assert.match(page, /pluginSearchTerms: .*greeting/);
  assert.match(
    page,
    /Copy .*github.com\/Pinelab-studio\/pinelab-vendure-plugins\/tree\/main\/plugins\/greeting/,
  );
  assert.ok(
    page.includes(
      '```sh\n# This copies the source files into your project\n' +
        'npx giget@latest gh:Pinelab-studio/pinelab-vendure-plugins/plugins/greeting#main src/plugins/greeting\n```',
    ),
  );
  assert.doesNotMatch(page, /npm install|pluginMetadata|changelog|npmjs/);
  assert.deepEqual(await readdir(new URL('vendure-plugin-greeting/', output)), [
    'index.md',
  ]);
});

for (const [directory, name, slug] of [
  ['vendure-plugin-invoices', 'invoices', 'pinelab-invoice-plugin'],
  ['vendure-scripts', 'vendure-scripts', 'vendure-scripts'],
]) {
  test(`${name} keeps the original npm URL and release history through migration and package removal`, async (t) => {
    const { root, output } = await fixture(t);
    const legacy = new URL(`packages/${directory}/`, root);
    await mkdir(legacy);
    await writeFile(
      new URL('package.json', legacy),
      JSON.stringify({
        name: `@pinelab/${slug}`,
        version: '1.0.0',
        description: name,
      }),
    );
    await writeFile(new URL('README.md', legacy), '# Legacy plugin');
    await writeFile(new URL('CHANGELOG.md', legacy), '# First release');
    const page = new URL(`${slug}/index.md`, output);
    const history = new URL('changelog.md', page);
    await generatePluginDocs(root, output);
    const npmPage = await readFile(page, 'utf8');
    assert.ok(npmPage.includes(`npm install @pinelab/${slug}`));
    assert.match(
      npmPage,
      new RegExp(`pluginMetadata: .*/plugin/${slug}/changelog/.*1\\.0\\.0`),
    );
    assert.match(await readFile(history, 'utf8'), /First release/);

    await addCopy(root, name);
    await generatePluginDocs(root, output);
    assert.deepEqual(await readdir(output), [slug]);
    const copy = await readFile(page, 'utf8');
    assert.match(copy, /Greets customers/);
    assert.doesNotMatch(copy, /Legacy plugin|pluginMetadata|npm install/);
    assert.match(await readFile(history, 'utf8'), /First release/);

    await rm(legacy, { recursive: true });
    await mkdir(new URL('docs-website/legacy-changelogs/', root), {
      recursive: true,
    });
    await writeFile(
      new URL(`docs-website/legacy-changelogs/${slug}.md`, root),
      '# Final release',
    );
    await generatePluginDocs(root, output);
    assert.equal(await readFile(page, 'utf8'), copy);
    assert.match(await readFile(history, 'utf8'), /Final release/);
  });
}

async function fixture(t: TestContext) {
  const root = pathToFileURL(
    `${await mkdtemp(join(tmpdir(), 'plugin-docs-'))}/`,
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(new URL('packages/', root));
  return { root, output: new URL('output/', root) };
}

async function addCopy(root: URL, name: string) {
  const directory = new URL(`plugins/${name}/`, root);
  await mkdir(directory, { recursive: true });
  await writeFile(
    new URL('README.md', directory),
    '# Greeting\n\nGreets customers.\n\n## Registration\n',
  );
}
