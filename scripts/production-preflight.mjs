import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
export function hasProductionReviewer(value) {
  return (
    value?.protection_rules?.some(
      (rule) =>
        rule.type === 'required_reviewers' &&
        Array.isArray(rule.reviewers) &&
        rule.reviewers.length > 0,
    ) === true
  );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const env = process.env;
    if (
      env.GITHUB_REPOSITORY !== 'CtrlAltHamza/Wedding_Planner' ||
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ||
      !/^\d+\.\d+\.\d+$/.test(env.RELEASE_VERSION ?? '')
    )
      throw new Error('Invalid production release context');
    if (JSON.parse(readFileSync('package.json', 'utf8')).version !== env.RELEASE_VERSION)
      throw new Error('The release tag must match the checked package version');
    const sha = execFileSync('git', ['rev-parse', 'refs/tags/v' + env.RELEASE_VERSION], {
      encoding: 'utf8',
    }).trim();
    const peeled = execFileSync('git', ['rev-parse', sha + '^{commit}'], {
      encoding: 'utf8',
    }).trim();
    if (peeled !== env.GITHUB_SHA) throw new Error('Release tag must point to this exact commit');
    execFileSync('git', ['merge-base', '--is-ancestor', peeled, 'origin/main'], {
      stdio: 'ignore',
    });
    const result = await fetch(
      'https://api.github.com/repos/CtrlAltHamza/Wedding_Planner/environments/production',
      {
        headers: {
          Authorization: 'Bearer ' + env.GH_TOKEN,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!result.ok || !hasProductionReviewer(await result.json()))
      throw new Error('The production environment must require a reviewer before deployment');
    console.log('Verified release tag, main ancestry and production approval rule.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Production preflight failed');
    process.exitCode = 1;
  }
}
