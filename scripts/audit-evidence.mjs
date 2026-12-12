import { readdir, readFile } from 'node:fs/promises';
if (process.env.CI && process.env.E2E_EVIDENCE === 'true') {
  const paths = await readdir('test-results', { recursive: true }).catch(() => []);
  for (const path of paths.filter((value) => value.endsWith('/error-context.md')).slice(0, 4)) {
    console.log('BROWSER_CONTEXT_BEGIN ' + path);
    console.log((await readFile('test-results/' + path, 'utf8')).slice(0, 14000));
    console.log('BROWSER_CONTEXT_END');
  }
  const selected = [
    paths.find((path) => path.includes('desktop-chromium') && path.endsWith('/light-overview.png')),
    paths.find(
      (path) => path.includes('desktop-chromium') && /(light-expenses|expenses)\.png$/.test(path),
    ),
    paths.find(
      (path) => path.includes('mobile-chromium') && /(light-expenses|expenses)\.png$/.test(path),
    ),
  ]
    .filter(Boolean)
    .map((path) => 'test-results/' + path);
  selected.push('audit-review/report-layout.png');
  for (const path of selected) {
    const data = await readFile(path).catch(() => undefined);
    if (!data || data.length > 1500000) continue;
    console.log('AUDIT_IMAGE_BEGIN ' + path.replace(/[^a-zA-Z0-9._/-]/g, '_'));
    const encoded = data.toString('base64');
    for (let offset = 0; offset < encoded.length; offset += 40000)
      console.log('AUDIT_IMAGE_CHUNK ' + encoded.slice(offset, offset + 40000));
    console.log('AUDIT_IMAGE_END');
  }
}
