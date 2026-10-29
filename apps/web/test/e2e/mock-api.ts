import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

interface Workspace {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  role: 'OWNER' | 'VIEWER';
}

const workspaces = new Map<string, Workspace[]>();
const dashboards = new Map<string, {
  workspace: Workspace;
  personnel: { total: number; active: number; onLeave: number };
  upcomingShifts: { count: number; items: Array<{ id: string; startsAt: string; endsAt: string; shiftName: string; scheduleName: string; requiredCount: number; assignedCount: number }> };
  missingDefinitions: Array<'departments' | 'employees' | 'shiftTypes' | 'rules'>;
}>();
interface Employee {
  id: string;
  fullName: string;
  profession: 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';
  fte: string;
  active: boolean;
  skills: string[];
  department: null;
  createdAt: string;
  updatedAt: string;
}
const employeesByWorkspace = new Map<string, Employee[]>();
const importReceipts = new Map<string, { hash: string; result: unknown }>();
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
  const rawBody = Buffer.concat(chunks);
  const contentType = request.headers['content-type'] ?? '';
  const body = contentType.includes('application/json') && rawBody.length
    ? JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>
    : {};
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
      id: randomUUID(),
      name: String(body.hospitalName ?? ''),
      unitName: String(body.unitName ?? ''),
      timezone: String(body.timezone ?? 'Europe/Istanbul'),
      role: body.unitName === 'İkinci Birim' ? 'VIEWER' : 'OWNER',
    };
    userWorkspaces.push(workspace);
    workspaces.set(session.accessToken, userWorkspaces);
    dashboards.set(workspace.id, {
      workspace,
      personnel: { total: 18, active: 16, onLeave: 2 },
      upcomingShifts: {
        count: 1,
        items: [{
          id: 'shift-demo-1',
          startsAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          endsAt: new Date(Date.now() + 32 * 60 * 60 * 1000).toISOString(),
          shiftName: 'Gündüz',
          scheduleName: 'Hazır çizelge',
          requiredCount: 4,
          assignedCount: 3,
        }],
      },
      missingDefinitions: ['rules'],
    });
    employeesByWorkspace.set(workspace.id, Array.from({ length: 12 }, (_, index) => ({
      id: `43f6c639-3df6-477b-9f58-${String(index + 1).padStart(12, '0')}`,
      fullName: `${workspace.unitName === 'İkinci Birim' ? 'İkinci Birim Personel' : 'Test Hemşire'} ${String(index + 1).padStart(2, '0')}`,
      profession: 'NURSE' as const,
      fte: '1.00',
      active: true,
      skills: ['ACLS'],
      department: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })));
    response.writeHead(201).end(JSON.stringify(workspace));
    return;
  }
  const dashboardMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/dashboard$/);
  if (dashboardMatch && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === dashboardMatch[1]);
    const dashboard = workspace ? dashboards.get(workspace.id) : undefined;
    if (!dashboard) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    response.writeHead(200).end(JSON.stringify(dashboard));
    return;
  }
  const employeesMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/employees(?:\/((?!imports(?:\/|$))[^/]+)(?:\/(activate|deactivate))?)?$/);
  if (employeesMatch && ['GET', 'POST', 'PATCH'].includes(request.method ?? '')) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === employeesMatch[1]);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    if (workspace.role === 'VIEWER') {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const employees = employeesByWorkspace.get(workspace.id) ?? [];
    const employeeId = employeesMatch[2];
    const action = employeesMatch[3];
    if (request.method === 'POST' && !employeeId) {
      const now = new Date().toISOString();
      const employee: Employee = {
        id: randomUUID(),
        fullName: String(body.fullName ?? ''),
        profession: body.profession as Employee['profession'],
        fte: Number(body.fte ?? 1).toFixed(2),
        active: true,
        skills: Array.isArray(body.skills) ? body.skills.map((skill) => String(skill).trim().toUpperCase()).sort() : [],
        department: null,
        createdAt: now,
        updatedAt: now,
      };
      employees.push(employee);
      employeesByWorkspace.set(workspace.id, employees);
      response.writeHead(201).end(JSON.stringify(employee));
      return;
    }
    const employee = employees.find((item) => item.id === employeeId);
    if (employeeId && !employee) {
      response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EMPLOYEE_NOT_FOUND' }));
      return;
    }
    if (request.method === 'GET' && !employeeId) {
      const search = url.searchParams.get('search')?.toLocaleLowerCase('tr-TR');
      const profession = url.searchParams.get('profession');
      const skillCode = url.searchParams.get('skillCode')?.toUpperCase();
      const active = url.searchParams.get('active');
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
      const pageSize = Math.max(1, Math.min(100, Number(url.searchParams.get('pageSize') ?? 20)));
      const filtered = employees.filter((item) => (!search || item.fullName.toLocaleLowerCase('tr-TR').includes(search))
        && (!profession || item.profession === profession)
        && (!skillCode || item.skills.includes(skillCode))
        && (active === null || String(item.active) === active))
        .sort((left, right) => left.fullName.localeCompare(right.fullName, 'tr') || left.id.localeCompare(right.id));
      response.writeHead(200).end(JSON.stringify({ items: filtered.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: filtered.length, totalPages: Math.ceil(filtered.length / pageSize) }));
      return;
    }
    if (request.method === 'GET' && employee) {
      response.writeHead(200).end(JSON.stringify(employee));
      return;
    }
    if (request.method === 'PATCH' && employee && action) {
      employee.active = action === 'activate';
      employee.updatedAt = new Date().toISOString();
      response.writeHead(200).end(JSON.stringify(employee));
      return;
    }
    if (request.method === 'PATCH' && employee) {
      if (typeof body.fullName === 'string') employee.fullName = body.fullName;
      if (typeof body.profession === 'string') employee.profession = body.profession as Employee['profession'];
      if (typeof body.fte === 'number') employee.fte = body.fte.toFixed(2);
      if (Array.isArray(body.skills)) employee.skills = body.skills.map((skill) => String(skill).trim().toUpperCase()).sort();
      employee.updatedAt = new Date().toISOString();
      response.writeHead(200).end(JSON.stringify(employee));
      return;
    }
  }
  const importMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/employees\/imports(?:\/(preview))?$/);
  if (importMatch && request.method === 'POST') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === importMatch[1]);
    if (!workspace || workspace.role === 'VIEWER') {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)?.slice(1).find(Boolean)?.trim();
    if (!boundary) {
      response.writeHead(400).end(JSON.stringify({ status: 400, code: 'MULTIPART_INVALID' }));
      return;
    }
    const parts = rawBody.toString('utf8').split(`--${boundary}`).map((part) => part.replace(/^\r\n|\r\n$/gu, ''));
    const extract = (name: string) => {
      const part = parts.find((candidate) => candidate.startsWith(`Content-Disposition: form-data; name="${name}"`));
      const separator = part?.indexOf('\r\n\r\n') ?? -1;
      return separator >= 0 ? part!.slice(separator + 4).replace(/\r\n$/u, '') : '';
    };
    const csv = extract('file');
    const lines = csv.split(/\r?\n/u).filter(Boolean).map((line) => line.split(','));
    const headers = lines[0] ?? [];
    const rows = lines.slice(1);
    const mapping = JSON.parse(extract('mapping')) as { fullName: number; profession: number; fte?: number };
    const validRows = rows.filter((row) => ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes((row[mapping.profession] ?? '').toUpperCase()));
    const invalidRows = rows.filter((row) => !['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes((row[mapping.profession] ?? '').toUpperCase()));
    if (importMatch[2] === 'preview') {
      response.writeHead(200).end(JSON.stringify({
        headers, sampleRows: rows.map((cells, index) => ({ sourceRow: index + 2, cells })), totalRows: rows.length,
        summary: { ready: validRows.length, invalid: invalidRows.length, duplicate: 0 },
        rows: rows.map((cells, index) => ({ sourceRow: index + 2, status: ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes((cells[mapping.profession] ?? '').toUpperCase()) ? 'READY' : 'INVALID', errorCodes: ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes((cells[mapping.profession] ?? '').toUpperCase()) ? [] : ['PROFESSION_INVALID'] })),
      }));
      return;
    }
    const key = `${workspace.id}:${request.headers['idempotency-key'] ?? ''}`;
    const hash = `${csv}\0${extract('mapping')}`;
    const prior = importReceipts.get(key);
    if (prior && prior.hash !== hash) {
      response.writeHead(409).end(JSON.stringify({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' }));
      return;
    }
    if (prior) {
      response.writeHead(200).end(JSON.stringify({ ...(prior.result as object), replayed: true }));
      return;
    }
    const employees = employeesByWorkspace.get(workspace.id) ?? [];
    const now = new Date().toISOString();
    const storedRows = rows.map((cells, index) => {
      const sourceRow = index + 2;
      if (!['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes((cells[mapping.profession] ?? '').toUpperCase())) return { sourceRow, status: 'INVALID', errorCodes: ['PROFESSION_INVALID'] };
      const employee: Employee = { id: randomUUID(), fullName: cells[mapping.fullName] ?? '', profession: (cells[mapping.profession] ?? 'NURSE').toUpperCase() as Employee['profession'], fte: Number(cells[mapping.fte ?? -1] ?? 1).toFixed(2), active: true, skills: [], department: null, createdAt: now, updatedAt: now };
      employees.push(employee);
      return { sourceRow, status: 'IMPORTED', employeeId: employee.id, errorCodes: [] };
    });
    employeesByWorkspace.set(workspace.id, employees);
    const result = { replayed: false, summary: { total: storedRows.length, imported: validRows.length, invalid: invalidRows.length, duplicate: 0 }, rows: storedRows };
    importReceipts.set(key, { hash, result });
    response.writeHead(201).end(JSON.stringify(result));
    return;
  }
  response.writeHead(404).end(JSON.stringify({ status: 404, code: 'ROUTE_NOT_FOUND' }));
});

server.listen(3101, '127.0.0.1');
