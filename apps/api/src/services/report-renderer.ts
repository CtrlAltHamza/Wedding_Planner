import PDFDocument from 'pdfkit';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ApiError } from '../errors.js';
import { writeCsv } from '../csv.js';

export interface ReportData {
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number | null)[][];
}
const maxBytes = 10485760 - 29;
export async function renderReport(data: ReportData, format: 'pdf' | 'csv'): Promise<Buffer> {
  if (data.rows.length > 2000)
    throw new ApiError(
      409,
      'REPORT_LIMIT',
      'Reports support up to 2000 rows; narrow the event scope',
    );
  if (format === 'csv') {
    const output = Buffer.from(writeCsv(data.headers, data.rows));
    if (output.length > maxBytes)
      throw new ApiError(409, 'REPORT_LIMIT', 'Report output exceeds 10 MiB');
    return output;
  }
  const font = await readFile(
    fileURLToPath(new URL('../../assets/fonts/NotoSansArabic.ttf', import.meta.url)),
  );
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 44, left: 44, right: 44 },
      info: { Title: data.title, Author: 'Wedding Planner', Producer: 'Wedding Planner' },
    });
    const chunks: Buffer[] = [];
    let bytes = 0,
      failed = false;
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      if ('destroy' in doc && typeof doc.destroy === 'function') doc.destroy();
      reject(error);
    };
    doc.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        fail(new ApiError(409, 'REPORT_LIMIT', 'Report output exceeds 10 MiB'));
        return;
      }
      chunks.push(chunk);
    });
    doc.once('error', fail);
    doc.once('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    try {
      doc.font(font).fontSize(21).fillColor('#283d34').text(data.title, { width: 507 });
      doc
        .moveDown(0.3)
        .fontSize(9)
        .fillColor('#535b56')
        .text(data.subtitle, { width: 507 })
        .moveDown();
      doc.fontSize(9).fillColor('#26332c');
      if (!data.rows.length) doc.text('No records in this report.');
      for (let index = 0; index < data.rows.length; index++) {
        const row = data.rows[index]!;
        const text = row.map((value, i) => data.headers[i] + ': ' + (value ?? '—')).join('\n');
        const height = doc.heightOfString(text, { width: 487, lineGap: 2 }) + 20;
        if (doc.y + height > doc.page.height - 44) doc.addPage();
        const y = doc.y;
        doc
          .save()
          .rect(44, y, 507, height)
          .fill(index % 2 === 0 ? '#f3f3ed' : '#ffffff')
          .restore();
        doc.text(text, 54, y + 8, { width: 487, lineGap: 2 });
        doc.y = y + height + 6;
      }
      doc.end();
    } catch (error) {
      fail(error instanceof Error ? error : new Error('Report rendering failed'));
    }
  });
}
