import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasProductionReviewer } from './production-preflight.mjs';
test('production requires an explicit reviewer rule, not only an environment name or wait timer', () => {
  for (const value of [
    undefined,
    {},
    { protection_rules: [] },
    { protection_rules: [{ type: 'wait_timer', wait_timer: 5 }] },
    { protection_rules: [{ type: 'required_reviewers', reviewers: [] }] },
  ])
    assert.equal(hasProductionReviewer(value), false);
  assert.equal(
    hasProductionReviewer({
      protection_rules: [
        {
          type: 'required_reviewers',
          reviewers: [{ type: 'User', reviewer: { login: 'CtrlAltHamza' } }],
        },
      ],
    }),
    true,
  );
});
