import { expect, test } from '@playwright/test';

test('staging web health route is uncached and opts out of search indexing', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  await expect(response).toBeOK();
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['x-robots-tag']).toMatch(/noindex/u);
  expect(await response.json()).toEqual({ status: 'ok', service: 'nobet-web' });
});

test('web readiness reflects API dependency readiness without caching', async ({ request }) => {
  const response = await request.get('/api/health/ready');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.json()).toEqual({ status: 'ready', service: 'nobet-web' });
});
