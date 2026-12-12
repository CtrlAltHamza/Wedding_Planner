import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
function versionParts(value) {
  if (!semver.test(value)) throw new Error('Use a stable semantic version');
  return value.split('.').map(Number);
}
export function expectedVersion(previous, messages) {
  if (!previous) return '1.0.0';
  const old = versionParts(previous);
  const breaking = messages.some(
    (message) => /^\w+(?:\([^)]+\))?!: /.test(message) || /^BREAKING[ -]CHANGE:/m.test(message),
  );
  const feature = messages.some((message) => /^feat(?:\([^)]+\))?: /.test(message));
  const fix = messages.some((message) => /^(fix|security|perf)(?:\([^)]+\))?: /.test(message));
  if (!breaking && !feature && !fix) return previous;
  const index = breaking ? 0 : feature ? 1 : 2;
  return old.map((part, i) => (i < index ? part : i === index ? part + 1 : 0)).join('.');
}
export function releaseNotes(messages, version) {
  versionParts(version);
  const groups = { Features: [], Fixes: [], Security: [], Maintenance: [] };
  for (const message of messages) {
    const subject = message.split('\n')[0].trim(),
      match = subject.match(
        /^(feat|fix|security|perf|refactor|docs|test|build|ci|chore)(\([^)]+\))?(!)?: (.+)$/,
      );
    if (!match) continue;
    const section =
      match[1] === 'feat'
        ? 'Features'
        : match[1] === 'fix'
          ? 'Fixes'
          : match[1] === 'security'
            ? 'Security'
            : 'Maintenance';
    const title = match[4].replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    groups[section].push(
      '- ' + (match[3] || /^BREAKING[ -]CHANGE:/m.test(message) ? '**Breaking:** ' : '') + title,
    );
  }
  return (
    '# Wedding Planner v' +
    version +
    '\n\n' +
    Object.entries(groups)
      .filter(([, items]) => items.length)
      .map(([heading, items]) => '## ' + heading + '\n\n' + [...new Set(items)].join('\n'))
      .join('\n\n') +
    '\n'
  );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  versionParts(version);
  const tags = execFileSync('git', ['tag', '--list', 'v*', '--sort=-version:refname'], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
  const output = (value) => {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, value + '\n');
  };
  if (tags.includes('v' + version)) output('needed=false');
  else {
    const previous = tags[0],
      range = previous ? previous + '..HEAD' : 'HEAD',
      messages = execFileSync('git', ['log', '--format=%B%x00', range], { encoding: 'utf8' })
        .split('\0')
        .map((message) => message.trim())
        .filter(Boolean),
      expected = expectedVersion(previous?.slice(1), messages);
    if (version !== expected) throw new Error('Expected Conventional Commit version ' + expected);
    writeFileSync('RELEASE_NOTES.md', releaseNotes(messages, version));
    output('needed=true');
    output('version=' + version);
  }
}
