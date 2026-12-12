import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { renderOrigin } from './deployment-config.mjs';
export function deploymentInputs(env) {
  const required = [
    'GITHUB_SHA',
    'GITHUB_REPOSITORY_ID',
    'RENDER_API_KEY',
    'RENDER_SERVICE_ID',
    'RENDER_API_ORIGIN',
    'VERCEL_TOKEN',
    'VERCEL_PROJECT_ID',
    'PROXY_SHARED_SECRET',
  ];
  for (const key of required)
    if (!env[key]) throw new Error('Missing deployment configuration: ' + key);
  if (
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA) ||
    !/^\d+$/.test(env.GITHUB_REPOSITORY_ID) ||
    !/^srv-[a-z0-9]+$/.test(env.RENDER_SERVICE_ID) ||
    !/^prj_[A-Za-z0-9]+$/.test(env.VERCEL_PROJECT_ID) ||
    !/^([a-f0-9]{64})$/i.test(env.PROXY_SHARED_SECRET)
  )
    throw new Error('Invalid deployment configuration');
  if (env.VERCEL_TEAM_ID && !/^team_[A-Za-z0-9]+$/.test(env.VERCEL_TEAM_ID))
    throw new Error('Invalid Vercel team');
  const origin = renderOrigin(env.RENDER_API_ORIGIN);
  return {
    origin,
    image: 'ghcr.io/ctrlalthamza/wedding-planner-api:sha-' + env.GITHUB_SHA,
    vercel: {
      name: 'wedding-planner',
      project: env.VERCEL_PROJECT_ID,
      target: 'production',
      gitSource: {
        type: 'github',
        repoId: Number(env.GITHUB_REPOSITORY_ID),
        ref: 'main',
        sha: env.GITHUB_SHA,
      },
      projectSettings: { nodeVersion: '24.x' },
    },
  };
}
export async function providerRequest(provider, path, token, { body, fetcher = fetch } = {}) {
  const host =
    provider === 'render'
      ? 'https://api.render.com'
      : provider === 'vercel'
        ? 'https://api.vercel.com'
        : null;
  if (!host || !path.startsWith('/') || path.startsWith('//'))
    throw new Error('Invalid provider endpoint');
  let response;
  try {
    response = await fetcher(host + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error(provider + ' request failed');
  }
  if (!response.ok) throw new Error(provider + ' returned HTTP ' + response.status);
  try {
    return await response.json();
  } catch {
    throw new Error(provider + ' returned an invalid response');
  }
}
export async function waitForDeployment(
  read,
  state,
  success,
  fail,
  { attempts = 120, pause = () => new Promise((r) => setTimeout(r, 10000)) } = {},
) {
  for (let i = 0; i < attempts; i++) {
    const result = await read(),
      current = state(result);
    if (current === success) return result;
    if (fail.includes(current)) throw new Error('Provider deployment failed');
    await pause();
  }
  throw new Error('Provider deployment timed out');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const env = process.env,
      config = deploymentInputs(env),
      service = '/v1/services/' + env.RENDER_SERVICE_ID;
    console.log('Deploying the verified API image to Render.');
    const api = await providerRequest('render', service + '/deploys', env.RENDER_API_KEY, {
      body: { clearCache: 'do_not_clear', imageUrl: config.image },
    });
    if (!/^[a-zA-Z0-9_-]+$/.test(api.id ?? '')) throw new Error('Invalid Render deployment ID');
    await waitForDeployment(
      () => providerRequest('render', service + '/deploys/' + api.id, env.RENDER_API_KEY),
      (r) => r.status,
      'live',
      ['build_failed', 'update_failed', 'canceled', 'deactivated'],
    );
    const health = await fetch(config.origin + '/readyz', {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!health.ok) throw new Error('API readiness failed');
    console.log('API is ready. Deploying the same commit to Vercel.');
    const query = env.VERCEL_TEAM_ID ? '?teamId=' + encodeURIComponent(env.VERCEL_TEAM_ID) : '';
    for (const [key, value] of Object.entries({
      RENDER_API_ORIGIN: config.origin,
      PROXY_SHARED_SECRET: env.PROXY_SHARED_SECRET,
    })) {
      const result = await providerRequest(
        'vercel',
        '/v10/projects/' +
          env.VERCEL_PROJECT_ID +
          '/env' +
          (query ? query + '&' : '?') +
          'upsert=true',
        env.VERCEL_TOKEN,
        { body: { key, value, type: 'encrypted', target: ['production'] } },
      );
      if (result.failed?.length) throw new Error('Vercel environment configuration failed');
    }
    const web = await providerRequest('vercel', '/v13/deployments' + query, env.VERCEL_TOKEN, {
      body: config.vercel,
    });
    if (!/^dpl_[A-Za-z0-9]+$/.test(web.id ?? '')) throw new Error('Invalid Vercel deployment ID');
    await waitForDeployment(
      () => providerRequest('vercel', '/v13/deployments/' + web.id + query, env.VERCEL_TOKEN),
      (r) =>
        r.readyState === 'READY' && r.readySubstate === 'PROMOTED' ? 'PROMOTED' : r.readyState,
      'PROMOTED',
      ['ERROR', 'CANCELED'],
    );
    console.log('Render and Vercel deployments completed.');
    if (env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        env.GITHUB_STEP_SUMMARY,
        'Verified commit deployed to Render and Vercel: `' + env.GITHUB_SHA + '`\n',
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Deployment failed');
    process.exitCode = 1;
  }
}
