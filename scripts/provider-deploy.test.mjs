import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deploymentInputs, providerRequest, waitForDeployment } from './provider-deploy.mjs';
const env = {
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_REPOSITORY_ID: '1493103986',
  RENDER_API_KEY: 'synthetic-render',
  RENDER_SERVICE_ID: 'srv-example',
  RENDER_API_ORIGIN: 'https://wedding-api.onrender.com',
  VERCEL_TOKEN: 'synthetic-vercel',
  VERCEL_PROJECT_ID: 'prj_example',
  PROXY_SHARED_SECRET: 'b'.repeat(64),
};
test('deployment pins both providers to the checked commit and keeps secrets out of its metadata', () => {
  const value = deploymentInputs(env);
  assert.equal(value.vercel.gitSource.sha, env.GITHUB_SHA);
  assert.equal(value.image, 'ghcr.io/ctrlalthamza/wedding-planner-api:sha-' + env.GITHUB_SHA);
  assert.equal(value.vercel.env, undefined);
  assert.equal(JSON.stringify(value.vercel).includes(env.PROXY_SHARED_SECRET), false);
  for (const entry of [
    { GITHUB_SHA: 'main' },
    { RENDER_API_ORIGIN: 'https://evil.test' },
    { VERCEL_PROJECT_ID: 'prj_x/escape' },
    { PROXY_SHARED_SECRET: '' },
  ])
    assert.throws(() => deploymentInputs({ ...env, ...entry }));
});
test('provider requests use fixed origins and never expose provider response text', async () => {
  let observed;
  await providerRequest('render', '/v1/services/srv-example/deploys', 'private', {
    body: { imageUrl: 'verified' },
    fetcher: async (url, options) => {
      observed = { url, options };
      return { ok: true, json: async () => ({ id: 'dep_example' }) };
    },
  });
  assert.equal(observed.url, 'https://api.render.com/v1/services/srv-example/deploys');
  assert.equal(observed.options.redirect, 'error');
  await assert.rejects(
    providerRequest('render', '/bad', 'private', {
      fetcher: async () => ({ ok: false, status: 403, text: async () => 'secret-response' }),
    }),
    (error) => error.message === 'render returned HTTP 403',
  );
  await assert.rejects(providerRequest('other', '/bad', 'private'));
});
test('deployment polling stops on failure, success or its fixed limit', async () => {
  let reads = 0;
  assert.equal(
    (
      await waitForDeployment(
        async () => ({ status: ++reads === 2 ? 'live' : 'building' }),
        (r) => r.status,
        'live',
        ['failed'],
        { pause: async () => {} },
      )
    ).status,
    'live',
  );
  await assert.rejects(
    waitForDeployment(
      async () => ({ status: 'failed' }),
      (r) => r.status,
      'live',
      ['failed'],
      { pause: async () => {} },
    ),
    /failed/,
  );
  await assert.rejects(
    waitForDeployment(
      async () => ({ status: 'building' }),
      (r) => r.status,
      'live',
      ['failed'],
      { attempts: 2, pause: async () => {} },
    ),
    /timed out/,
  );
});
