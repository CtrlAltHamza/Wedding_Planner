import { mkdir, writeFile } from 'node:fs/promises';
import { renderReport } from '../apps/api/dist/services/report-renderer.js';
if (process.env.CI !== 'true') throw new Error('Synthetic PDF review runs in isolated CI');
await mkdir('audit-review', { recursive: true });
const pdf = await renderReport(
  {
    title: 'Synthetic Walima | مثالی ولیمہ',
    subtitle: 'Synthetic layout review | PKR | Asia/Karachi | 2027-01-15',
    headers: ['Guest / مہمان', 'RSVP', 'Party size', 'Phone', 'Consent'],
    rows: Array.from({ length: 12 }, (_, index) => [
      index % 2 === 0 ? 'مثالی خاندان' : 'Synthetic planning family ' + (index + 1),
      index % 3 === 0 ? 'Accepted' : 'Pending',
      2,
      '+12025550101',
      'Synthetic written opt-in. This layout fixture contains no real guest data.',
    ]),
  },
  'pdf',
);
await writeFile('audit-review/report-layout.pdf', pdf);
console.log('Prepared synthetic bilingual, multipage PDF for visual review.');
