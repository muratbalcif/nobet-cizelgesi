import { createServer } from 'node:http';

interface Workspace {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  role: 'OWNER';
}

const workspaces = new Map<string, Workspace[]>();
const pendingVerification = new Map<string, string>();
interface Session {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  unavailable?: boolean;
}
const sessionsByAccess = new Map<string, Session>();
const sessionsByRefresh = new Map<string, Session>();
let nextUser = 0;

function tokenPair(session: Session) {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    tokenType: 'Bearer',
    expiresAt: session.accessExpiresAt.toISOString(),
    refreshExpiresAt: session.refreshExpiresAt.toISOString(),
  };
}

function createSession({ expiredAccess = false, unavailable = false, registerRefresh = true } = {}): Session {
  const id = ++nextUser;
  const session: Session = {
    accessToken: id.toString(16).padStart(64, 'a'),
    refreshToken: id.toString(16).padStart(64, 'b'),
    accessExpiresAt: new Date(Date.now() + (expiredAccess ? -60_000 : 900_000)),
    refreshExpiresAt: new Date(Date.now() + 2_592_000_000),
    unavailable,
  };
  sessionsByAccess.set(session.accessToken, session);
  workspaces.set(session.accessToken, []);
  if (registerRefresh) sessionsByRefresh.set(session.refreshToken, session);
  return session;
}

function revokeSession(session: Session) {
  sessionsByAccess.delete(session.accessToken);
  sessionsByRefresh.delete(session.refreshToken);
  workspaces.delete(session.accessToken);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1:3101');
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> : {};
  response.setHeader('content-type', 'application/json; charset=utf-8');

  if (url.pathname === '/health') {
    response.writeHead(200).end(JSON.stringify({ status: 'ok' }));
    return;
  }
  if (url.pathname === '/v1/auth/login' && request.method === 'POST') {
    const email = String(body.email ?? '');
    if (pendingVerification.has(email)) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'INVALID_CREDENTIALS' }));
      return;
    }
    const session = createSession({
      expiredAccess: email === 'expired-access@example.test' || email === 'revoked@example.test',
      unavailable: email === 'unavailable@example.test',
      registerRefresh: email !== 'revoked@example.test',
    });
    response.writeHead(200).end(JSON.stringify(tokenPair(session)));
    return;
  }
  if (url.pathname === '/v1/auth/register' && request.method === 'POST') {
    const email = String(body.email ?? '');
    pendingVerification.set(email, 'a'.repeat(64));
    response.writeHead(202).end(JSON.stringify({ message: 'E-postanı doğrulamak için bağlantı gönderdik.' }));
    return;
  }
  if (url.pathname === '/v1/auth/verify-email' && request.method === 'POST') {
    const email = [...pendingVerification].find(([, token]) => token === body.token)?.[0];
    if (!email) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'ACTION_TOKEN_INVALID' }));
      return;
    }
    pendingVerification.delete(email);
    response.writeHead(200).end(JSON.stringify({ success: true }));
    return;
  }
  if (url.pathname === '/v1/auth/logout' && request.method === 'POST') {
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : '';
    const session = sessionsByRefresh.get(refreshToken);
    if (!session) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    revokeSession(session);
    response.writeHead(200).end(JSON.stringify({ success: true }));
    return;
  }
  if (url.pathname === '/v1/auth/refresh' && request.method === 'POST') {
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : '';
    const session = sessionsByRefresh.get(refreshToken);
    if (!session || session.refreshExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'REFRESH_TOKEN_REUSED' }));
      return;
    }
    const existingWorkspaces = workspaces.get(session.accessToken) ?? [];
    sessionsByAccess.delete(session.accessToken);
    sessionsByRefresh.delete(session.refreshToken);
    session.accessToken = (++nextUser).toString(16).padStart(64, 'c');
    session.refreshToken = nextUser.toString(16).padStart(64, 'd');
    session.accessExpiresAt = new Date(Date.now() + 900_000);
    sessionsByAccess.set(session.accessToken, session);
    sessionsByRefresh.set(session.refreshToken, session);
    workspaces.set(session.accessToken, existingWorkspaces);
    response.writeHead(200).end(JSON.stringify(tokenPair(session)));
    return;
  }
  if (url.pathname === '/v1/workspaces' && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    if (session.unavailable) {
      response.writeHead(503).end(JSON.stringify({ status: 503, code: 'SERVICE_UNAVAILABLE' }));
      return;
    }
    response.writeHead(200).end(JSON.stringify(workspaces.get(session.accessToken) ?? []));
    return;
  }
  if (url.pathname === '/v1/workspaces' && request.method === 'POST') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const userWorkspaces = workspaces.get(session.accessToken) ?? [];
    const workspace: Workspace = {
      id: '9f3ea773-ade3-492a-9b1f-930c74683840',
      name: String(body.hospitalName ?? ''),
      unitName: String(body.unitName ?? ''),
      timezone: String(body.timezone ?? 'Europe/Istanbul'),
      role: 'OWNER',
    };
    userWorkspaces.push(workspace);
    workspaces.set(session.accessToken, userWorkspaces);
    response.writeHead(201).end(JSON.stringify(workspace));
    return;
  }
  response.writeHead(404).end(JSON.stringify({ status: 404, code: 'ROUTE_NOT_FOUND' }));
});

server.listen(3101, '127.0.0.1');
