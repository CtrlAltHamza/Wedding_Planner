import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedVersion, releaseNotes } from './release-notes.mjs';
test('Conventional Commit changes choose a stable semantic release', () => {
  assert.equal(expectedVersion(undefined, ['feat: first release']), '1.0.0');
  assert.equal(expectedVersion('1.2.3', ['fix(auth): reject expired tokens']), '1.2.4');
  assert.equal(expectedVersion('1.2.3', ['feat: add charts', 'fix: bug']), '1.3.0');
  assert.equal(expectedVersion('1.2.3', ['feat(api)!: change payload']), '2.0.0');
  assert.equal(
    expectedVersion('1.2.3', ['refactor: schema\n\nBREAKING CHANGE: changed shape']),
    '2.0.0',
  );
  assert.equal(expectedVersion('1.2.3', ['docs: clarify runbook']), '1.2.3');
  assert.throws(() => expectedVersion('1.2.3;unsafe', ['feat: no']));
});
test('release notes group and deduplicate changes while escaping raw HTML', () => {
  const notes = releaseNotes(
    [
      'feat: charts',
      'fix: undo',
      'security: token checks',
      'feat: charts',
      'feat!: <script>payload</script>',
      'Merge pull request',
    ],
    '2.0.0',
  );
  assert.match(notes, /## Features/);
  assert.match(notes, /## Fixes/);
  assert.match(notes, /## Security/);
  assert.equal(notes.split('- charts').length - 1, 1);
  assert.match(notes, /\*\*Breaking:\*\* &lt;script&gt;/);
  assert.doesNotMatch(notes, /<script>|Merge pull request/);
});
