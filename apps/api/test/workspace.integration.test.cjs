const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const port = 32000 + Math.floor(Math.random() * 10000);
const base = 'http://127.0.0.1:' + port + '/v1';
let server;

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  const json = await response.json();
  return { status: response.status, json };
}

before(async () => {
  server = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), API_HOST: '127.0.0.1' },
    stdio: 'pipe',
  });
  let exitMessage = '';
  server.stderr.on('data', (buffer) => { exitMessage += buffer.toString(); });
  for (let retry = 0; retry < 70; retry++) {
    if (server.exitCode !== null) throw new Error('API exited before ready: ' + exitMessage);
    try {
      const response = await fetch(base + '/health', { signal: AbortSignal.timeout(300) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('API did not start in time: ' + exitMessage);
});

after(() => {
  if (server && server.exitCode === null) server.kill('SIGTERM');
});

test('two self-service unit managers remain isolated and sessions can be revoked', async () => {
  const suffix = randomUUID();
  const credsA = { email: 'a-' + suffix + '@example.test', password: 'correct-horse-battery-staple!' };
  const credsB = { email: 'b-' + suffix + '@example.test', password: 'correct-horse-battery-staple!' };
  const a = await request('/auth/register', 'POST', null, credsA);
  const b = await request('/auth/register', 'POST', null, credsB);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const tokenA = a.json.accessToken;
  const tokenB = b.json.accessToken;
  assert.match(tokenA, /^[a-f0-9]{64}$/);
  const workspaceA = await request('/workspaces', 'POST', tokenA, { hospitalName: 'Shared display name', unitName: 'Emergency' });
  const workspaceB = await request('/workspaces', 'POST', tokenB, { hospitalName: 'Shared display name', unitName: 'Emergency' });
  assert.equal(workspaceA.status, 201);
  assert.equal(workspaceB.status, 201);
  assert.notEqual(workspaceA.json.id, workspaceB.json.id);
  const listA = await request('/workspaces', 'GET', tokenA);
  assert.deepEqual(listA.json.map((x) => x.id), [workspaceA.json.id]);
  assert.equal((await request('/workspaces/' + workspaceB.json.id, 'GET', tokenA)).status, 403);
  assert.equal((await request('/workspaces/' + workspaceA.json.id, 'GET', tokenB)).status, 403);
  assert.equal((await request('/workspaces/' + workspaceA.json.id)).status, 401);
  assert.equal((await request('/auth/logout', 'POST', tokenA)).status, 200);
  assert.equal((await request('/workspaces', 'GET', tokenA)).status, 401);
  assert.equal((await request('/workspaces/' + workspaceB.json.id, 'GET', tokenB)).status, 200);
});

test('refresh rotates access tokens and rejects reuse of a previous refresh token', async () => {
  const creds = { email: 'refresh-' + randomUUID() + '@example.test', password: 'long-random-test-password!' };
  const registered = await request('/auth/register', 'POST', null, creds);
  assert.equal(registered.status, 201);
  const oldAccess = registered.json.accessToken;
  const oldRefresh = registered.json.refreshToken;
  assert.match(oldRefresh, /^[0-9a-f-]{36}\.[a-f0-9]{64}$/);

  const updated = await request('/auth/refresh', 'POST', null, { refreshToken: oldRefresh });
  assert.equal(updated.status, 200);
  assert.notEqual(updated.json.accessToken, oldAccess);
  assert.notEqual(updated.json.refreshToken, oldRefresh);
  assert.equal((await request('/workspaces', 'GET', oldAccess)).status, 401);
  assert.equal((await request('/workspaces', 'GET', updated.json.accessToken)).status, 200);

  const replay = await request('/auth/refresh', 'POST', null, { refreshToken: oldRefresh });
  assert.equal(replay.status, 401);
  assert.equal((await request('/workspaces', 'GET', updated.json.accessToken)).status, 401);
});

test('workspace creation commits membership, audit and outbox atomically', async () => {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const creds = { email: 'audit-' + randomUUID() + '@example.test', password: 'long-random-test-password!' };
    const user = await request('/auth/register', 'POST', null, creds);
    assert.equal(user.status, 201);
    const response = await request('/workspaces', 'POST', user.json.accessToken, {
      hospitalName: 'Synthetic test facility',
      unitName: 'Surgery',
    });
    assert.equal(response.status, 201);
    const id = response.json.id;
    assert.equal(await prisma.workspaceMembership.count({ where: { organizationId: id, active: true, role: 'OWNER' } }), 1);
    assert.equal(await prisma.auditEntry.count({ where: { organizationId: id, action: 'WORKSPACE_CREATED' } }), 1);
    assert.equal(await prisma.outboxEvent.count({ where: { organizationId: id, eventType: 'workspace.created.v1' } }), 1);
  } finally {
    await prisma.$disconnect();
  }
});
