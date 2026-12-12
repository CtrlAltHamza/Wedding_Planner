import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const references = [
  'node:24.24.0-alpine3.25',
  'nginx/nginx-unprivileged:1.30.9-alpine-slim',
  'postgres:16.16-alpine3.25',
  'grafana/k6:2.4.0',
  'prom/prometheus:v3.17.0',
];
const paths = [
  'apps/api/Dockerfile',
  'apps/web/Dockerfile',
  'infra/docker-compose.yml',
  'scripts/check-monitoring.sh',
  '.github/workflows/e2e.yml',
  '.github/workflows/bootstrap.yml',
];

for (const reference of references) {
  let digest;
  for (const path of paths) {
    const file = new URL(`../${path}`, import.meta.url);
    const content = readFileSync(file, 'utf8');
    if (!content.includes(reference) || content.includes(`${reference}@sha256:`)) continue;
    if (!digest) {
      const output = execFileSync('docker', ['buildx', 'imagetools', 'inspect', reference], {
        encoding: 'utf8',
      });
      digest = output.match(/^Digest:\s+(sha256:[a-f0-9]{64})\s*$/m)?.[1];
      if (!digest) throw new Error(`Cannot resolve an immutable digest for ${reference}`);
    }
    writeFileSync(file, content.replaceAll(reference, `${reference}@${digest}`));
    console.log(`Pinned ${reference} in ${path}`);
  }
}
