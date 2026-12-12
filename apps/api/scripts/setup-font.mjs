import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const target = new URL('../assets/fonts/NotoSansArabic.ttf', import.meta.url);
const blob = 'f1d01edce4ebaedcbe9a06fc75fec07b304ec3df';
function verify(data) {
  // Verify the pinned Git object, including its blob header and exact length.
  return (
    data.length === 844676 &&
    createHash('sha1')
      .update(Buffer.from('blob ' + data.length + '\0'))
      .update(data)
      .digest('hex') === blob
  );
}
try {
  let font;
  try {
    font = await readFile(target);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!font) {
    const response = await fetch(
      'https://raw.githubusercontent.com/google/fonts/97b86ff6f36da243cc5de16185f9e82eebec2970/ofl/notosansarabic/NotoSansArabic%5Bwdth%2Cwght%5D.ttf',
      { redirect: 'error', signal: AbortSignal.timeout(20000) },
    );
    if (!response.ok) throw new Error('Font download failed');
    font = Buffer.from(await response.arrayBuffer());
    if (!verify(font)) throw new Error('Font integrity failed');
    await mkdir(new URL('.', target), { recursive: true });
    await writeFile(target, font);
  } else if (!verify(font)) throw new Error('Font integrity failed');
  console.log('Pinned report font verified.');
} catch {
  console.error(
    'Report font could not be prepared. Check network access and the pinned font asset.',
  );
  process.exitCode = 1;
}
