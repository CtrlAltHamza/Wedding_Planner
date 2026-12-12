import { readdir, readFile } from 'node:fs/promises';
if (process.env.CI && process.env.E2E_EVIDENCE === 'true') {
  const paths = await readdir('test-results', { recursive: true }).catch(() => []);
  const selected = [
    paths.find((path) => path.includes('desktop-chromium') && path.endsWith('/light-overview.png')),
    paths.find(
      (path) => path.includes('desktop-chromium') && /(light-expenses|expenses)\.png$/.test(path),
    ),
    paths.find(
      (path) => path.includes('mobile-chromium') && /(light-expenses|expenses)\.png$/.test(path),
    ),
  ].filter(Boolean);
  for (const path of selected) {
    const data = await readFile('test-results/' + path);
    if (data.length > 1500000) continue;
    console.log('AUDIT_IMAGE_BEGIN ' + path.replace(/[^a-zA-Z0-9._/-]/g, '_'));
    const encoded = data.toString('base64');
    for (let offset = 0; offset < encoded.length; offset += 40000)
      console.log('AUDIT_IMAGE_CHUNK ' + encoded.slice(offset, offset + 40000));
    console.log('AUDIT_IMAGE_END');
  }
}
