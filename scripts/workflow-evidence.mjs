import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const changed = execFileSync('git', ['diff', '--name-only', '--', '.github/workflows'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(Boolean);
for (const path of changed) {
  if (!/^\.github\/workflows\/[a-z0-9_.-]+\.ya?ml$/.test(path))
    throw new Error('Unexpected workflow path');
  const content = readFileSync(path, 'utf8');
  if (content.length > 60000) throw new Error('Workflow evidence is too large');
  console.log('WORKFLOW_EVIDENCE ' + JSON.stringify({ path, content }));
}
