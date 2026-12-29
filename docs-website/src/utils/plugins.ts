import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';

const repository = new URL('../../../', import.meta.url);
const excluded = new Set(['test', 'util', '_vendure-plugin-template']);
const legacySlugs: Record<string, string> = {
  invoices: 'pinelab-invoice-plugin',
  'frequently-bought-together': 'pinelab-frequently-bought-together-plugin',
  'remote-asset-downloader': 'remote-asset-downloader',
  'vendure-scripts': 'vendure-scripts',
};

/** Fetch all public GitHub contributors at build time, preserving contribution order. */
export async function getContributors() {
  const contributors: Array<{
    login: string;
    html_url: string;
    avatar_url: string;
    contributions: number;
  }> = [];
  try {
    for (let page = 1; ; page++) {
      const response = await fetch(
        `https://api.github.com/repos/Pinelab-studio/pinelab-vendure-plugins/contributors?per_page=100&page=${page}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      if (!response.ok) {
        throw new Error(`Unable to fetch contributors (${response.status})`);
      }
      const batch = (await response.json()) as typeof contributors;
      contributors.push(...batch);
      if (batch.length < 100) return contributors;
    }
  } catch (error) {
    console.warn(
      'Unable to fetch contributors; hiding contributors section.',
      error,
    );
    return [];
  }
}

/** Read package documentation without changing or duplicating its source files. */
export async function getPlugins(root = repository) {
  const packages = new URL('packages/', root);
  const snapshot = JSON.parse(
    await readFile(
      new URL('../../plugin-downloads.json', import.meta.url),
      'utf8',
    ),
  ) as { downloads: Record<string, number> };
  const directories = await readdir(packages, { withFileTypes: true });
  const npmPlugins = await Promise.all(
    directories
      .filter(
        (directory) => directory.isDirectory() && !excluded.has(directory.name),
      )
      .map(async (directory) => {
        const base = new URL(`${directory.name}/`, packages);
        const [metadata, readme, changelog] = await Promise.all([
          readFile(new URL('package.json', base), 'utf8'),
          readFile(new URL('README.md', base), 'utf8'),
          readFile(new URL('CHANGELOG.md', base), 'utf8'),
        ]);
        const pkg = JSON.parse(metadata) as {
          name: string;
          description: string;
          version: string;
          keywords?: string[];
        };
        const packageFiles = await readdir(base);
        const sourceFiles = packageFiles.includes('src')
          ? await readdir(new URL('src/', base))
          : [];
        const pluginFile = sourceFiles.find((file) =>
          file.endsWith('.plugin.ts'),
        );
        const pluginSource = pluginFile
          ? await readFile(new URL(`src/${pluginFile}`, base), 'utf8')
          : '';
        const compatibility = pluginSource.match(
          /compatibility:\s*['"]([^'"]+)['"]/,
        )?.[1];
        const title = readme.split('\n')[0].replace(/^#\s*/, '').trim();
        return {
          ...pkg,
          kind: 'npm' as const,
          monthlyDownloads: snapshot.downloads[pkg.name] ?? 0,
          title,
          slug: pkg.name.replace('@pinelab/', ''),
          directory: directory.name,
          compatibility,
          readme: readme.replace(/^.*Official documentation.*$/gm, ''),
          changelog,
        };
      }),
  );
  const copies = new URL('plugins/', root);
  const folders = existsSync(copies)
    ? await readdir(copies, { withFileTypes: true })
    : [];
  const copyPlugins = await Promise.all(
    folders
      .filter((folder) => folder.isDirectory())
      .map(async ({ name }) => {
        const slug = legacySlugs[name] ?? `vendure-plugin-${name}`;
        const legacy = npmPlugins.find((plugin) => plugin.slug === slug);
        const archive = new URL(
          `docs-website/legacy-changelogs/${slug}.md`,
          root,
        );
        const readme = await readFile(
          new URL(`${name}/README.md`, copies),
          'utf8',
        );
        const [heading, ...body] = readme.trim().split(/\r?\n/);
        const description = body
          .join('\n')
          .trim()
          .split(/\n\s*\n/)[0]
          .replace(/\s+/g, ' ');
        if (!heading.startsWith('# ') || !description) {
          throw new Error(
            `plugins/${name}/README.md needs a title and description`,
          );
        }
        return {
          kind: 'copy-in' as const,
          slug,
          directory: name,
          title: heading.slice(2).trim(),
          description,
          readme,
          monthlyDownloads: 0,
          changelog:
            legacy?.changelog ??
            (existsSync(archive) ? await readFile(archive, 'utf8') : undefined),
        };
      }),
  );
  const migrated = new Set(copyPlugins.map((plugin) => plugin.slug));
  const plugins = [
    ...copyPlugins,
    ...npmPlugins.filter((plugin) => !migrated.has(plugin.slug)),
  ];
  return plugins.sort(
    (a, b) =>
      b.monthlyDownloads - a.monthlyDownloads || a.title.localeCompare(b.title),
  );
}
