import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

interface CalendarItem {
  scheduleId: string;
  revisionId: string;
  revisionNumber: number;
  revisionStatus: string;
}

async function signedIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page).toHaveURL(/\/app$/);
}

async function createWorkspace(page: Page, unitName: string): Promise<string> {
  const result = await page.evaluate(async (unit) => {
    const response = await fetch('/api/backend/workspaces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hospitalName: 'Synthetic Hospital', unitName: unit }),
    });
    if (!response.ok) throw new Error('Workspace fixture creation failed');
    const data = await response.json() as { id: string };
    return data.id;
  }, unitName);
  expect(result).toMatch(/^[a-f0-9-]{36}$/i);
  return result;
}

async function publishedIds(page: Page, workspaceId: string) {
  const response = await page.request.get(`/api/backend/workspaces/${workspaceId}/schedules/calendar?year=2026&month=11`);
  expect(response.status()).toBe(200);
  const result = await response.json() as { items: CalendarItem[] };
  const published = result.items.find(item => item.revisionStatus === 'PUBLISHED');
  const draft = result.items.find(item => item.revisionStatus === 'DRAFT');
  expect(published).toBeDefined();
  expect(draft).toBeDefined();
  return { scheduleId: published!.scheduleId, revisionId: published!.revisionId,
    revisionNumber: published!.revisionNumber, draftRevisionId: draft!.revisionId };
}

function publishedPath(workspaceId: string, scheduleId: string, revisionId: string): string {
  return `/api/backend/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${revisionId}/published`;
}

async function downloadFromLink(page: Page, href: string) {
  const downloadPromise = page.waitForEvent('download');
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, href);
  const download = await downloadPromise;
  return { download, bytes: await readFile(await download.path()) };
}

test('OWNER downloads published PDF and XLSX through authenticated Next proxy', async ({ page }) => {
  const browserConsole: string[] = [];
  page.on('console', message => browserConsole.push(message.text()));
  await signedIn(page, 'published-owner@example.test');
  const workspaceId = await createWorkspace(page, 'Acil Servis');
  const ids = await publishedIds(page, workspaceId);
  const url = publishedPath(workspaceId, ids.scheduleId, ids.revisionId);

  const summaryResponse = await page.request.get(url);
  expect(summaryResponse.status()).toBe(200);
  const summary = await summaryResponse.json() as {
    workspaceId: string; scheduleId: string; revisionId: string; revisionNumber: number;
  };
  expect(summary).toMatchObject({workspaceId,scheduleId:ids.scheduleId,
    revisionId:ids.revisionId,revisionNumber:ids.revisionNumber});

  const pdfUrl = url + '/pdf?paper=A3&layout=matrix';
  const pdfHttp = await page.request.get(pdfUrl);
  expect(pdfHttp.status()).toBe(200);
  expect(pdfHttp.headers()['content-type']).toMatch(/^application\/pdf/);
  expect(pdfHttp.headers()['cache-control']).toMatch(/no-store/);
  expect(pdfHttp.headers()['x-content-type-options']).toBe('nosniff');
  const {download: pdf,bytes:pdfBytes} = await downloadFromLink(page,pdfUrl);
  expect(pdf.suggestedFilename()).toBe(`nobet-cizelgesi-r${ids.revisionNumber}-a3-matrix.pdf`);
  expect(pdfBytes.subarray(0,5).toString('ascii')).toBe('%PDF-');

  const xlsxUrl = url + '/xlsx';
  const xlsxHttp = await page.request.get(xlsxUrl);
  expect(xlsxHttp.status()).toBe(200);
  expect(xlsxHttp.headers()['content-type']).toMatch(/application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
  expect(xlsxHttp.headers()['cache-control']).toMatch(/no-store/);
  const {download:xlsx,bytes:xlsxBytes} = await downloadFromLink(page,xlsxUrl);
  expect(xlsx.suggestedFilename()).toBe(`nobet-cizelgesi-r${ids.revisionNumber}.xlsx`);
  expect([...xlsxBytes.subarray(0,4)]).toEqual([0x50,0x4b,0x03,0x04]);

  // No raw user names, authorization tokens, or fixture data in console output.
  expect(browserConsole.join('\n')).not.toContain('Test Hemşire');
  expect(browserConsole.join('\n')).not.toContain('Bearer ');
  expect(browserConsole.join('\n')).not.toContain('Synthetic revision');
});

test('SCHEDULER may export; VIEWER may read but cannot download', async ({ page }) => {
  await signedIn(page,'published-scheduler@example.test');
  const schedulerId = await createWorkspace(page,'E2E Scheduler Birimi');
  const scheduler = await publishedIds(page,schedulerId);
  const schedulerUrl=publishedPath(schedulerId,scheduler.scheduleId,scheduler.revisionId);
  expect((await page.request.get(schedulerUrl)).status()).toBe(200);
  expect((await page.request.get(schedulerUrl+'/pdf')).status()).toBe(200);
  expect((await page.request.get(schedulerUrl+'/xlsx')).status()).toBe(200);

  const viewerId = await createWorkspace(page,'İkinci Birim');
  const viewer = await publishedIds(page,viewerId);
  const viewerUrl=publishedPath(viewerId,viewer.scheduleId,viewer.revisionId);
  expect((await page.request.get(viewerUrl)).status()).toBe(200);
  expect((await page.request.get(viewerUrl+'/pdf')).status()).toBe(403);
  expect((await page.request.get(viewerUrl+'/xlsx')).status()).toBe(403);
});

test('another workspace cannot read/export foreign schedule and drafts cannot be published', async ({ page }) => {
  await signedIn(page,'published-tenants@example.test');
  const firstId = await createWorkspace(page,'Acil Servis');
  const secondId = await createWorkspace(page,'İkinci Birim');
  const first = await publishedIds(page,firstId);
  const foreignUrl = publishedPath(secondId,first.scheduleId,first.revisionId);
  expect((await page.request.get(foreignUrl)).status()).toBe(404);
  expect((await page.request.get(foreignUrl+'/pdf')).status()).toBe(403 === 404 ? 403 : 404);
  expect((await page.request.get(foreignUrl+'/xlsx')).status()).toBe(403); // VIEWER cannot export, regardless of target.
  const draftUrl = publishedPath(firstId,first.scheduleId,first.draftRevisionId);
  expect((await page.request.get(draftUrl)).status()).toBe(404);
  expect((await page.request.get(draftUrl+'/pdf')).status()).toBe(404);
});

test('anonymous published read and downloads return 401 without cookies', async ({ browser, request }) => {
  // Playwright request fixture has a separate cookie jar from browser contexts.
  const context = await browser.newContext();
  try {
    const response = await context.request.get('/api/backend/workspaces/11111111-1111-4111-8111-111111111111/schedules/22222222-2222-4222-8222-222222222222/revisions/33333333-3333-4333-8333-333333333333/published');
    expect(response.status()).toBe(401);
    for(const ext of ['/pdf','/xlsx']) {
      const exported=await context.request.get(response.url()+ext);
      expect(exported.status()).toBe(401);
    }
  } finally {
    await context.close();
  }
});
