import { readFile, writeFile } from 'node:fs/promises';
const file = new URL('../apps/web/package.json', import.meta.url);
const pkg = JSON.parse(await readFile(file, 'utf8'));
for (const [name, major] of Object.entries({ 'react-router-dom': 7, '@hookform/resolvers': 5 })) {
  const response = await fetch('https://registry.npmjs.org/' + encodeURIComponent(name), {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Cannot resolve compatible frontend dependencies');
  const registry = await response.json();
  const versions = Object.keys(registry.versions)
    .filter((v) => new RegExp('^' + major + '[.][0-9]+[.][0-9]+$').test(v))
    .sort((a, b) => {
      const x = a.split('.').map(Number),
        y = b.split('.').map(Number);
      return x[1] - y[1] || x[2] - y[2];
    });
  if (!versions.length) throw new Error('No compatible dependency version');
  pkg.dependencies[name] = versions.at(-1);
  console.log('Pinned ' + name + ' ' + versions.at(-1));
}
await writeFile(file, JSON.stringify(pkg, null, 2) + '\n');
