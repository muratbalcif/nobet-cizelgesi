import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

interface Workspace {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  industryCode: string;
  role: 'OWNER' | 'SCHEDULER' | 'VIEWER';
}

const workspaces = new Map<string, Workspace[]>();
const dashboards = new Map<string, {
  workspace: Workspace;
  personnel: { total: number; active: number; onLeave: number };
  upcomingShifts: { count: number; items: Array<{ id: string; startsAt: string; endsAt: string; shiftName: string; scheduleName: string; requiredCount: number; assignedCount: number }> };
  missingDefinitions: Array<'departments' | 'employees' | 'shiftTypes' | 'rules'>;
}>();
interface MockCalendarItem {
  localDate: string; shiftId: string; scheduleId: string; scheduleName: string; departmentId: string; departmentName: string;
  revisionId: string; revisionNumber: number; revisionStatus: 'DRAFT' | 'GENERATING' | 'READY' | 'PUBLISHED'; revisionVersion: number;
  startsAt: string; endsAt: string; shiftTypeId: string; shiftTypeName: string; shiftPeriod: 'DAY' | 'NIGHT'; requiredCount: number;
  assignments: Array<{ employeeId: string; fullName: string; profession: string; source: 'GENERATED' | 'MANUAL'; departmentName: string | null; skills: string[]; verificationStatus: 'VERIFIED' | 'UNVERIFIED_EXTERNAL' }>;
  assignedCount: number; openCount: number; warningCodes: string[];
}
const calendarsByWorkspace = new Map<string, MockCalendarItem[]>();
const failedCalendarRequests = new Set<string>();
interface Employee {
  id: string;
  fullName: string;
  profession: 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER' | null;
  jobCategoryId?: string | null;
  jobCategory?: { code: string; displayName: string } | null;
  fte: string;
  active: boolean;
  skills: string[];
  department: null;
  createdAt: string;
  updatedAt: string;
}
function employeeProfessionLabel(employee: Employee): string {
  return employee.jobCategory?.displayName ?? employee.profession ?? 'Belirtilmemiş';
}
const employeesByWorkspace = new Map<string, Employee[]>();
const departmentsByWorkspace = new Map<string,Array<{id:string;name:string}>>();
const jobCategoriesByWorkspace = new Map<string, Array<{ id: string; code: string; displayName: string; active: boolean }>>();
const ruleProfilesByWorkspace = new Map<string, Array<{id:string;version:number;templateCode:string;checksum:string;snapshot:Record<string,unknown>;createdAt:string}>>();

interface MockLeave {
  id: string;
  employeeId: string;
  employee: { id: string; fullName: string };
  startsAt: string;
  endsAt: string;
  leaveType: 'ANNUAL' | 'PERSONAL' | 'UNPAID' | 'OTHER';
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
}
interface MockAvailability {
  id: string;
  employeeId: string;
  employee: { id: string; fullName: string };
  startsAt: string;
  endsAt: string;
  kind: 'UNAVAILABLE' | 'PREFERENCE';
  preferenceCode: 'DAY' | 'NIGHT' | 'WEEKEND' | null;
  weight: number | null;
}
interface MockShiftType {
  id: string;
  code: string;
  name: string;
  startMinute: number;
  durationMinutes: number;
  period: 'DAY' | 'NIGHT' | null;
  active: boolean;
}
interface MockShiftNeedRule {
  id: string;
  shiftTypeId: string;
  dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';
  weekday: number | null;
  requiredCount: number;
  profession: Employee['profession'];
  requiredSkillCode: string | null;
  active: boolean;
  shiftType: MockShiftType;
}
interface MockHoliday { id: string; date: string; name: string; active: boolean }
type MockTemporaryStatus = 'UNVERIFIED_EXTERNAL' | 'MANUALLY_CONFIRMED' | 'CANCELLED';
interface MockTemporaryRequest {
  id: string; externalPersonId: string; sourceUnitLabel: string; startsAt: string; endsAt: string;
  reason: 'EMERGENCY_COVER' | 'SURGE_COVER' | 'OTHER'; status: MockTemporaryStatus;
  manuallyConfirmedBy: string | null; manuallyConfirmedAt: string | null; verificationWarning: string;
}
interface MockExternalPerson { id: string; displayName: string; requests: MockTemporaryRequest[] }
interface MockRuleSnapshot {
  minimumRestMinutes: number;
  maximumWorkMinutesPerRolling7Days: number;
  maximumConsecutiveShiftDays: number;
  fairnessWeights: { weekend: number; night: number; holiday?: number; preference?: number };
  requiredQualifications: Array<{ profession: Employee['profession']; skillCode: string }>;
}
interface MockRuleSetVersion {
  id: string;
  ruleSetId: string;
  organizationId: string;
  version: number;
  schemaVersion: number;
  checksum: string;
  snapshot: MockRuleSnapshot;
  createdBy: string;
  createdAt: string;
}
function mockTemporaryWarning(status: MockTemporaryStatus): string {
  const manual = status === 'MANUALLY_CONFIRMED' ? 'Birim içinde manuel olarak doğrulandı; ' : '';
  return `${status === 'UNVERIFIED_EXTERNAL' ? 'UNVERIFIED_EXTERNAL: ' : manual}kaynak birim onayı, yetkinlikler, dinlenme süresi ve diğer birimin çizelgesiyle çakışmalar doğrulanmamıştır.`;
}
const leavesByWorkspace = new Map<string, MockLeave[]>();
const availabilityByWorkspace = new Map<string, MockAvailability[]>();
const shiftTypesByWorkspace = new Map<string, MockShiftType[]>();
const shiftRulesByWorkspace = new Map<string, MockShiftNeedRule[]>();
const holidaysByWorkspace = new Map<string, MockHoliday[]>();
const temporaryPeopleByWorkspace = new Map<string, MockExternalPerson[]>();
const ruleVersionsByWorkspace = new Map<string, MockRuleSetVersion[]>();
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

  if (['/health', '/health/ready', '/v1/health', '/v1/health/ready'].includes(url.pathname)) {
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
  if (url.pathname === '/v1/auth/resend-verification' && request.method === 'POST') {
    // Never reveal whether a matching account exists.
    response.writeHead(202).end(JSON.stringify({message:'If the account needs verification, an email will be sent.'}));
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
  if (url.pathname === '/v1/workspaces/industries' && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    response.writeHead(200).end(JSON.stringify([
      { code: 'HEALTHCARE', displayName: 'Sağlık' },
      { code: 'SECURITY', displayName: 'Güvenlik' },
      { code: 'PUBLIC_SERVICES', displayName: 'Kamu ve belediye' },
      { code: 'MANUFACTURING', displayName: 'Üretim ve sanayi' },
      { code: 'RETAIL_SERVICES', displayName: 'Hizmet ve perakende' },
      { code: 'CUSTOM', displayName: 'Diğer' },
    ]));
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
      name: String(body.organizationName ?? body.hospitalName ?? ''),
      industryCode: String(body.industryCode ?? 'HEALTHCARE'),
      unitName: String(body.unitName ?? ''),
      timezone: String(body.timezone ?? 'Europe/Istanbul'),
      role: body.unitName === 'İkinci Birim' ? 'VIEWER' : body.unitName === 'E2E Scheduler Birimi' ? 'SCHEDULER' : 'OWNER',
    };
    jobCategoriesByWorkspace.set(workspace.id, workspace.industryCode === 'HEALTHCARE'
      ? [
        {id:randomUUID(),code:'DOCTOR',displayName:'Doktor',active:true},
        {id:randomUUID(),code:'NURSE',displayName:'Hemşire',active:true},
        {id:randomUUID(),code:'MIDWIFE',displayName:'Ebe',active:true},
        {id:randomUUID(),code:'TECHNICIAN',displayName:'Teknisyen',active:true},
        {id:randomUUID(),code:'OTHER',displayName:'Diğer sağlık personeli',active:true},
      ] : []);
    departmentsByWorkspace.set(workspace.id,[{id:randomUUID(),name:workspace.unitName}]);
    userWorkspaces.push(workspace);
    workspaces.set(session.accessToken, userWorkspaces);
    dashboards.set(workspace.id, {
      workspace,
      personnel: workspace.industryCode === 'HEALTHCARE' ? { total: 18, active: 16, onLeave: 2 } : { total: 0, active: 0, onLeave: 0 },
      upcomingShifts: {
        count: workspace.industryCode === 'HEALTHCARE' ? 1 : 0,
        items: workspace.industryCode === 'HEALTHCARE' ? [{
          id: 'shift-demo-1',
          startsAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          endsAt: new Date(Date.now() + 32 * 60 * 60 * 1000).toISOString(),
          shiftName: 'Gündüz',
          scheduleName: 'Hazır çizelge',
          requiredCount: 4,
          assignedCount: 3,
        }] : [],
      },
      missingDefinitions: workspace.industryCode === 'HEALTHCARE' ? ['rules'] : ['employees','shiftTypes','rules'],
    });
    employeesByWorkspace.set(workspace.id, Array.from({ length: workspace.industryCode === 'HEALTHCARE' ? 12 : 0 }, (_, index) => ({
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
    leavesByWorkspace.set(workspace.id, []);
    availabilityByWorkspace.set(workspace.id, []);
    shiftTypesByWorkspace.set(workspace.id, []);
    shiftRulesByWorkspace.set(workspace.id, []);
    holidaysByWorkspace.set(workspace.id, workspace.unitName === 'Acil Servis' ? [{
      id: `holiday-${workspace.id}`, date: '2026-11-02', name: 'Acil Servis Kurum Tatili', active: true,
    }] : []);
    temporaryPeopleByWorkspace.set(workspace.id, []);
    ruleVersionsByWorkspace.set(workspace.id, []);
    const calendarEmployees = employeesByWorkspace.get(workspace.id) ?? [];
    const octoberScheduleId = randomUUID();
    const octoberRevisionId = randomUUID();
    const monthlyScheduleId = randomUUID();
    const publishedRevisionId = randomUUID();
    const draftRevisionId = randomUUID();
    const octoberShiftId = randomUUID();
    const dayShiftId = randomUUID();
    const nightShiftId = randomUUID();
    const calendarRows: MockCalendarItem[] = [
      {
        localDate: '2026-10-31', shiftId: octoberShiftId, scheduleId: octoberScheduleId,
        scheduleName: 'Ekim çizelgesi', departmentId: `department-${workspace.id}`, departmentName: workspace.unitName,
        revisionId: octoberRevisionId, revisionNumber: 1, revisionStatus: 'PUBLISHED', revisionVersion: 1,
        startsAt: '2026-10-31T05:00:00.000Z', endsAt: '2026-10-31T13:00:00.000Z', shiftTypeId: `day-${workspace.id}`,
        shiftTypeName: 'Ekim gündüz vardiyası', shiftPeriod: 'DAY', requiredCount: 1,
        assignments: [{ employeeId: calendarEmployees[0]?.id ?? 'employee-1', fullName: calendarEmployees[0]?.fullName ?? 'Test personel', profession: 'NURSE', source: 'MANUAL', departmentName: workspace.unitName, skills: ['ACLS'], verificationStatus: 'VERIFIED' }],
        assignedCount: 1, openCount: 0, warningCodes: [],
      },
      {
        localDate: '2026-11-02', shiftId: dayShiftId, scheduleId: monthlyScheduleId,
        scheduleName: 'Kasım çizelgesi', departmentId: `department-${workspace.id}`, departmentName: workspace.unitName,
        revisionId: publishedRevisionId, revisionNumber: 1, revisionStatus: 'PUBLISHED', revisionVersion: 1,
        startsAt: '2026-11-02T05:00:00.000Z', endsAt: '2026-11-02T13:00:00.000Z', shiftTypeId: `day-${workspace.id}`,
        shiftTypeName: 'Gündüz vardiyası', shiftPeriod: 'DAY', requiredCount: 2,
        assignments: [{ employeeId: calendarEmployees[0]?.id ?? 'employee-1', fullName: calendarEmployees[0]?.fullName ?? 'Test personel', profession: 'NURSE', source: 'MANUAL', departmentName: workspace.unitName, skills: ['ACLS'], verificationStatus: 'VERIFIED' }],
        assignedCount: 1, openCount: 1, warningCodes: [],
      },
      {
        localDate: '2026-11-03', shiftId: nightShiftId, scheduleId: monthlyScheduleId,
        scheduleName: 'Kasım çizelgesi', departmentId: `department-${workspace.id}`, departmentName: workspace.unitName,
        revisionId: draftRevisionId, revisionNumber: 2, revisionStatus: 'DRAFT', revisionVersion: 4,
        startsAt: '2026-11-03T17:00:00.000Z', endsAt: '2026-11-04T05:00:00.000Z', shiftTypeId: `night-${workspace.id}`,
        shiftTypeName: 'Nöbet', shiftPeriod: 'NIGHT', requiredCount: workspace.unitName === 'Sürükle Bırak Birimi' || workspace.unitName === 'Geçersiz Atama' || workspace.unitName === 'Eski Revizyon' ? 2 : 1,
        assignments: [
          { employeeId: calendarEmployees[1]?.id ?? 'employee-2', fullName: calendarEmployees[1]?.fullName ?? 'Sentetik personel', profession: 'NURSE', source: 'GENERATED', departmentName: workspace.unitName, skills: ['ACLS'], verificationStatus: 'VERIFIED' },
        ],
        assignedCount: 1, openCount: workspace.unitName === 'Sürükle Bırak Birimi' || workspace.unitName === 'Geçersiz Atama' || workspace.unitName === 'Eski Revizyon' ? 1 : 0,
        warningCodes: workspace.unitName === 'Sürükle Bırak Birimi' || workspace.unitName === 'Geçersiz Atama' || workspace.unitName === 'Eski Revizyon' ? [] : ['UNVERIFIED_EXTERNAL'],
      },
    ];
    if (workspace.unitName === 'Sürükle Bırak Birimi') {
      const employee = calendarEmployees[2];
      calendarRows.push({
        localDate: '2026-11-04', shiftId: randomUUID(), scheduleId: monthlyScheduleId,
        scheduleName: 'Kasım çizelgesi', departmentId: `department-${workspace.id}`, departmentName: workspace.unitName,
        revisionId: draftRevisionId, revisionNumber: 2, revisionStatus: 'DRAFT', revisionVersion: 4,
        startsAt: '2026-11-04T17:00:00.000Z', endsAt: '2026-11-05T05:00:00.000Z', shiftTypeId: `night-${workspace.id}`,
        shiftTypeName: 'Gece ek vardiya', shiftPeriod: 'NIGHT', requiredCount: 1,
        assignments: [{ employeeId: employee?.id ?? 'employee-3', fullName: employee?.fullName ?? 'Sentetik personel 03', profession: 'NURSE', source: 'MANUAL', departmentName: workspace.unitName, skills: ['ACLS'], verificationStatus: 'VERIFIED' }],
        assignedCount: 1, openCount: 0, warningCodes: [],
      });
      calendarRows.push({
        localDate: '2026-11-06', shiftId: randomUUID(), scheduleId: monthlyScheduleId,
        scheduleName: 'Kasım çizelgesi', departmentId: `department-${workspace.id}`, departmentName: workspace.unitName,
        revisionId: draftRevisionId, revisionNumber: 2, revisionStatus: 'DRAFT', revisionVersion: 4,
        startsAt: '2026-11-06T08:00:00.000Z', endsAt: '2026-11-06T16:00:00.000Z', shiftTypeId: `day-${workspace.id}`,
        shiftTypeName: 'Gündüz boş vardiya', shiftPeriod: 'DAY', requiredCount: 1,
        assignments: [], assignedCount: 0, openCount: 1, warningCodes: [],
      });
    }
    calendarsByWorkspace.set(workspace.id, workspace.industryCode !== 'HEALTHCARE' || workspace.unitName === 'Boş Birim' ? [] : calendarRows.filter((row) =>
      row.localDate.startsWith('2026-11-') || (workspace.unitName === 'Acil Servis' && row.localDate.startsWith('2026-10-'))));
    response.writeHead(201).end(JSON.stringify(workspace));
    return;
  }
  const deptMatch=url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/departments$/);
  if(deptMatch && ['GET','POST'].includes(request.method??'')){
    const token=request.headers.authorization?.replace(/^Bearer\s+/i,'')??'';
    const session=sessionsByAccess.get(token);
    if(!session||session.accessExpiresAt.getTime()<=Date.now()){
      response.writeHead(401).end(JSON.stringify({status:401,code:'AUTH_REQUIRED'}));return;
    }
    const workspace=(workspaces.get(token)??[]).find(row=>row.id===deptMatch[1]);
    if(!workspace){response.writeHead(403).end(JSON.stringify({status:403,code:'WORKSPACE_ACCESS_DENIED'}));return;}
    const rows=departmentsByWorkspace.get(workspace.id)??[];
    if(request.method==='GET'){response.writeHead(200).end(JSON.stringify(rows));return;}
    if(workspace.role!=='OWNER'){response.writeHead(403).end(JSON.stringify({status:403,code:'WORKSPACE_ACCESS_DENIED'}));return;}
    const name=String(body.name??'').trim();
    if(name.length<2||name.length>120){response.writeHead(400).end(JSON.stringify({status:400,code:'DEPARTMENT_NAME_INVALID'}));return;}
    if(rows.some(row=>row.name===name)){response.writeHead(409).end(JSON.stringify({status:409,code:'DEPARTMENT_ALREADY_EXISTS'}));return;}
    const created={id:randomUUID(),name};
    departmentsByWorkspace.set(workspace.id,[...rows,created]);
    response.writeHead(201).end(JSON.stringify(created));return;
  }
  const categoryMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/job-categories$/);
  if (categoryMatch && ['GET','POST'].includes(request.method ?? '')) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({status:401,code:'AUTH_REQUIRED'}));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find(row => row.id === categoryMatch[1]);
    if (!workspace || workspace.role === 'VIEWER') {
      response.writeHead(403).end(JSON.stringify({status:403,code:'WORKSPACE_ACCESS_DENIED'}));
      return;
    }
    const current = jobCategoriesByWorkspace.get(workspace.id) ?? [];
    if (request.method === 'GET') {
      response.writeHead(200).end(JSON.stringify(current));
      return;
    }
    const code = String(body.code ?? '').trim().toUpperCase();
    const displayName = String(body.displayName ?? '').trim();
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(code) || displayName.length < 2) {
      response.writeHead(400).end(JSON.stringify({status:400,code:'JOB_CATEGORY_INVALID'}));
      return;
    }
    if (current.some(row => row.code === code)) {
      response.writeHead(409).end(JSON.stringify({status:409,code:'JOB_CATEGORY_EXISTS'}));
      return;
    }
    const created = {id:randomUUID(),code,displayName,active:true};
    jobCategoriesByWorkspace.set(workspace.id,[...current,created]);
    response.writeHead(201).end(JSON.stringify(created));
    return;
  }
  const ruleProfileMatch=url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/rule-profiles(?:\/(templates|versions))?$/);
  if(ruleProfileMatch && ['GET','POST'].includes(request.method??'')) {
    const token=request.headers.authorization?.replace(/^Bearer\s+/i,'')??'';
    const session=sessionsByAccess.get(token);
    if(!session || session.accessExpiresAt.getTime()<=Date.now()) {
      response.writeHead(401).end(JSON.stringify({status:401,code:'AUTH_REQUIRED'}));return;
    }
    const workspace=(workspaces.get(token)??[]).find(item=>item.id===ruleProfileMatch[1]);
    if(!workspace) {response.writeHead(403).end(JSON.stringify({status:403,code:'WORKSPACE_ACCESS_DENIED'}));return;}
    const history=ruleProfilesByWorkspace.get(workspace.id)??[];
    const snapshot={schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,
      maximumConsecutiveShiftDays:6,fairnessWeights:{night:35,weekend:35,holiday:20,preference:10},
      requiredQualifications:[]};
    if(ruleProfileMatch[2]==='templates' && request.method==='GET') {
      response.writeHead(200).end(JSON.stringify([{code:'BALANCED',version:1,industryCode:workspace.industryCode,
        label:'Dengeli vardiya',description:'Sentetik örnek şablon',checksum:'a'.repeat(64),snapshot}]));
      return;
    }
    if(request.method==='GET') {
      response.writeHead(200).end(JSON.stringify(ruleProfileMatch[2]==='versions' ? {items:[...history].reverse()} : {current:history.at(-1)??null}));
      return;
    }
    if(workspace.role==='VIEWER' || ruleProfileMatch[2]!=='versions') {
      response.writeHead(403).end(JSON.stringify({status:403,code:'WORKSPACE_ACCESS_DENIED'}));return;
    }
    if(body.expectedVersion!==undefined && body.expectedVersion!==history.length) {
      response.writeHead(409).end(JSON.stringify({status:409,code:'RULE_PROFILE_VERSION_CONFLICT'}));return;
    }
    if(body.templateCode!=='BALANCED' || body.templateVersion!==1) {
      response.writeHead(400).end(JSON.stringify({status:400,code:'RULE_TEMPLATE_NOT_AVAILABLE_FOR_SECTOR'}));return;
    }
    const overrides=(body.overrides??{}) as Record<string,unknown>;
    const saved={id:randomUUID(),version:history.length+1,templateCode:'BALANCED',checksum:'b'.repeat(64),
      snapshot:{...snapshot,...overrides},createdAt:new Date().toISOString()};
    ruleProfilesByWorkspace.set(workspace.id,[...history,saved]);
    response.writeHead(201).end(JSON.stringify(saved));return;
  }
  const billingMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/billing$/);
  if (billingMatch && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const current = (workspaces.get(token) ?? []).find((item) => item.id === billingMatch[1]);
    if (!current || current.role !== 'OWNER') {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const employeeCount = employeesByWorkspace.get(current.id)?.filter((item) => item.active).length ?? 0;
    response.writeHead(200).end(JSON.stringify({
      workspaceId: current.id, plan: 'TRIAL', status: 'TRIALING',
      trialEndsAt: '2099-11-15T00:00:00.000Z', periodEndsAt: '2099-11-15T00:00:00.000Z',
      cancelAtPeriodEnd: false, billingEnabled: false,
      usage: { activeEmployees: employeeCount, ownedWorkspaces: (workspaces.get(token) ?? []).filter((item) => item.role === 'OWNER').length,
        generationsThisMonth: 0, periodKey: '2026-10' },
      limits: { maxActiveEmployees: 20, maxWorkspaces: 2, monthlyGenerations: 20,
        allowExport: true, allowAdvancedRules: true },
      message: null,
    }));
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
  const assignmentMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions\/([^/]+)\/assignments$/);
  const forkMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions$/);
  const revisionCompareMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions\/compare$/);
  const revisionListMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions$/);
  if ((revisionListMatch && request.method === 'GET') || (revisionCompareMatch && request.method === 'GET')) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' })); return;
    }
    const match = revisionCompareMatch ?? revisionListMatch!;
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === match[1]);
    if (!workspace) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
    const rows = (calendarsByWorkspace.get(workspace.id) ?? []).filter((item) => item.scheduleId === match[2]);
    const revisionRows = new Map<string, MockCalendarItem[]>();
    for (const row of rows) revisionRows.set(row.revisionId, [...(revisionRows.get(row.revisionId) ?? []), row]);
    const ordered = [...revisionRows.entries()].map(([id, items]) => ({ id, items })).sort((a, b) => b.items[0]!.revisionNumber - a.items[0]!.revisionNumber);
    const revisions = ordered.map(({ id, items }, index) => {
      const current = items[0]!;
      const parent = ordered[index + 1]?.items ?? [];
      const parentShiftIds = new Set(parent.map(({ shiftId }) => shiftId));
      const currentShiftIds = new Set(items.map(({ shiftId }) => shiftId));
      const summary = {
        addedShifts: items.filter(({ shiftId }) => !parentShiftIds.has(shiftId)).length,
        removedShifts: parent.filter(({ shiftId }) => !currentShiftIds.has(shiftId)).length,
        changedShifts: 0, addedAssignments: 0, removedAssignments: 0, changedAssignments: 0, totalChanges: 0,
      };
      summary.totalChanges = summary.addedShifts + summary.removedShifts;
      const employeeId = sessionsByAccess.get(token)?.accessToken.slice(0, 8) ?? null;
      return {
        id, scheduleId: current.scheduleId, revisionNumber: current.revisionNumber,
        parentRevisionId: ordered[index + 1]?.id ?? null, status: current.revisionStatus,
        version: current.revisionVersion, startDate: `${current.localDate.slice(0, 7)}-01`,
        endDate: `${current.localDate.slice(0, 7)}-30`, rulesetVersionId: null,
        createdBy: employeeId, updatedBy: employeeId, createdAt: '2026-10-29T10:00:00.000Z',
        updatedAt: '2026-10-29T10:00:00.000Z', publishedAt: current.revisionStatus === 'PUBLISHED' ? '2026-10-29T10:00:00.000Z' : null,
        snapshotHash: null, generationJobId: null, changeSummary: summary,
      };
    });
    if (revisionCompareMatch) {
      const baseId = url.searchParams.get('baseRevisionId');
      const targetId = url.searchParams.get('targetRevisionId');
      const base = revisions.find((revision) => revision.id === baseId);
      const target = revisions.find((revision) => revision.id === targetId);
      if (!base || !target || base.id === target.id) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'SCHEDULE_REVISION_NOT_FOUND' })); return; }
      response.writeHead(200).end(JSON.stringify({ baseRevision: base, targetRevision: target, shifts: { added: [], removed: [], changed: [] }, assignments: { added: [], removed: [], changed: [] }, summary: { addedShifts: 0, removedShifts: 0, changedShifts: 0, addedAssignments: 0, removedAssignments: 0, changedAssignments: 0, totalChanges: 0 } })); return;
    }
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') ?? 20)));
    response.writeHead(200).end(JSON.stringify({ items: revisions.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, totalItems: revisions.length, totalPages: Math.ceil(revisions.length / pageSize) } })); return;
  }
  if ((assignmentMatch && request.method === 'PATCH') || (forkMatch && request.method === 'POST')) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' })); return;
    }
    const workspaceId = (assignmentMatch ?? forkMatch)![1];
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === workspaceId);
    if (!workspace) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
    if (workspace.role === 'VIEWER') { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_PERMISSION_DENIED' })); return; }
    if (workspace.unitName === 'Geçersiz Atama') { response.writeHead(409).end(JSON.stringify({ status: 409, code: 'EMPLOYEE_SHIFT_OVERLAP' })); return; }
    if (workspace.unitName === 'Eski Revizyon') { response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_REVISION_VERSION_CONFLICT' })); return; }
    const rows = calendarsByWorkspace.get(workspaceId) ?? [];
    if (assignmentMatch) {
      const scheduleId = assignmentMatch[2];
      const revisionId = assignmentMatch[3];
      const target = rows.find((item) => item.scheduleId === scheduleId && item.revisionId === revisionId && item.shiftId === body.shiftId);
      if (!target || target.revisionStatus === 'PUBLISHED' || target.revisionVersion !== body.expectedVersion) {
        response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_REVISION_VERSION_CONFLICT' })); return;
      }
      if (body.operation === 'SWAP') {
        const other = rows.find((item) => item.scheduleId === scheduleId && item.revisionId === revisionId && item.shiftId === body.sourceAssignmentShiftId
          && item.assignments.some(({ employeeId }) => employeeId === body.replacementEmployeeId));
        const targetAssignment = target.assignments.find(({ employeeId }) => employeeId === body.employeeId);
        if (!other || !targetAssignment) { response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_ASSIGNMENT_NOT_FOUND' })); return; }
        const otherIndex = other.assignments.findIndex(({ employeeId }) => employeeId === body.replacementEmployeeId);
        const targetIndex = target.assignments.findIndex(({ employeeId }) => employeeId === body.employeeId);
        const employeeRows = employeesByWorkspace.get(workspaceId) ?? [];
        other.assignments[otherIndex] = { ...other.assignments[otherIndex], employeeId: String(body.employeeId), fullName: employeeRows.find(({ id }) => id === body.employeeId)?.fullName ?? 'Personel' };
        target.assignments[targetIndex] = { ...targetAssignment, employeeId: String(body.replacementEmployeeId), fullName: employeeRows.find(({ id }) => id === body.replacementEmployeeId)?.fullName ?? 'Personel' };
        for (const item of rows.filter((row) => row.scheduleId === scheduleId && row.revisionId === revisionId)) {
          item.revisionVersion += 1; item.revisionStatus = 'DRAFT';
        }
      } else if (body.operation === 'MOVE') {
        const source = rows.find((item) => item.scheduleId === scheduleId && item.revisionId === revisionId && item.shiftId === body.sourceAssignmentShiftId);
        const sourceIndex = source?.assignments.findIndex(({ employeeId }) => employeeId === body.employeeId) ?? -1;
        const employee = (employeesByWorkspace.get(workspaceId) ?? []).find(({ id }) => id === body.employeeId);
        if (!source || source === target || sourceIndex < 0) { response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_ASSIGNMENT_NOT_FOUND' })); return; }
        if (!employee) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EMPLOYEE_NOT_FOUND' })); return; }
        if (target.assignments.length >= target.requiredCount || target.assignments.some(({ employeeId }) => employeeId === body.employeeId)) {
          response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED' })); return;
        }
        source.assignments.splice(sourceIndex, 1);
        source.assignedCount = source.assignments.length; source.openCount = Math.max(0, source.requiredCount - source.assignedCount);
        target.assignments.push({ employeeId: employee.id, fullName: employee.fullName, profession: employeeProfessionLabel(employee), source: 'MANUAL', departmentName: workspace.unitName, skills: employee.skills, verificationStatus: 'VERIFIED' });
        for (const item of rows.filter((row) => row.scheduleId === scheduleId && row.revisionId === revisionId)) {
          item.revisionVersion += 1; item.revisionStatus = 'DRAFT';
        }
      } else if (body.operation === 'ASSIGN' || body.operation === 'REPLACE' || body.operation === 'REMOVE') {
        if (body.operation === 'REMOVE' || body.operation === 'REPLACE') target.assignments = target.assignments.filter(({ employeeId }) => employeeId !== body.employeeId);
        if (body.operation !== 'REMOVE') {
          const employee = (employeesByWorkspace.get(workspaceId) ?? []).find(({ id }) => id === (body.operation === 'REPLACE' ? body.replacementEmployeeId : body.employeeId));
          if (!employee) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EMPLOYEE_NOT_FOUND' })); return; }
          target.assignments.push({ employeeId: employee.id, fullName: employee.fullName, profession: employeeProfessionLabel(employee), source: 'MANUAL', departmentName: workspace.unitName, skills: employee.skills, verificationStatus: 'VERIFIED' });
        }
      }
      target.assignedCount = target.assignments.length;
      target.openCount = Math.max(0, target.requiredCount - target.assignedCount);
      if (body.operation !== 'MOVE' && body.operation !== 'SWAP') { target.revisionStatus = 'DRAFT'; target.revisionVersion += 1; }
      response.writeHead(200).end(JSON.stringify({ ok: true, version: target.revisionVersion })); return;
    }
    const [, , scheduleId] = forkMatch!;
    const sourceRevisionId = String(body.sourceRevisionId ?? '');
    const source = rows.filter((item) => item.scheduleId === scheduleId && item.revisionId === sourceRevisionId);
    if (!source.length || source[0].revisionStatus !== 'PUBLISHED' || source.some((item) => item.revisionVersion !== body.expectedVersion)) {
      response.writeHead(409).end(JSON.stringify({ status: 409, code: 'SCHEDULE_REVISION_SOURCE_STALE' })); return;
    }
    const revisionId = `revision-fork-${randomUUID()}`;
    const shiftMap = new Map<string, string>();
    for (const item of source) shiftMap.set(item.shiftId, `shift-fork-${randomUUID()}`);
    const nextRevisionNumber = Math.max(0, ...rows.filter((item) => item.scheduleId === scheduleId).map((item) => item.revisionNumber)) + 1;
    rows.push(...source.map((item) => ({ ...structuredClone(item), shiftId: shiftMap.get(item.shiftId)!, revisionId,
      revisionNumber: nextRevisionNumber, revisionStatus: 'DRAFT' as const, revisionVersion: 1 })));
    response.writeHead(201).end(JSON.stringify({ id: revisionId, status: 'DRAFT', version: 1 })); return;
  }
  const calendarMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/calendar$/);
  // F3-11 fixture: published-only read/export contract. All identifiers are synthetic.
  // No employee names, bearer tokens, or file bytes are written to logs.
  const publishedMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions\/([^/]+)\/published(?:\/(pdf|xlsx))?$/);
  if (publishedMatch && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status:401, code:'AUTH_REQUIRED' })); return;
    }
    const workspace = (workspaces.get(token) ?? []).find(item=>item.id===publishedMatch[1]);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status:403, code:'WORKSPACE_ACCESS_DENIED' })); return;
    }
    const format=publishedMatch[4];
    if (format && workspace.role==='VIEWER') {
      response.writeHead(403).end(JSON.stringify({ status:403, code:'WORKSPACE_PERMISSION_DENIED' })); return;
    }
    const rows=(calendarsByWorkspace.get(workspace.id) ?? []);
    const revision=rows.find(item=>item.scheduleId===publishedMatch[2] &&
      item.revisionId===publishedMatch[3] && item.revisionStatus==='PUBLISHED');
    const current=rows.filter(item=>item.scheduleId===publishedMatch[2])
      .filter(item=>item.revisionStatus==='PUBLISHED')
      .sort((a,b)=>b.revisionNumber-a.revisionNumber)[0];
    if (!revision || !current || current.revisionId!==revision.revisionId) {
      response.writeHead(404).end(JSON.stringify({ status:404, code:'PUBLISHED_SCHEDULE_NOT_FOUND' })); return;
    }
    const secureHeaders = {
      'cache-control':'private, no-store, no-cache, max-age=0, must-revalidate',
      'x-content-type-options':'nosniff',
      'x-correlation-id':randomUUID(),
    };
    if (!format) {
      response.writeHead(200, {...secureHeaders,'content-type':'application/json; charset=utf-8'})
        .end(JSON.stringify({ workspaceId:workspace.id,scheduleId:revision.scheduleId,
          revisionId:revision.revisionId,revisionNumber:revision.revisionNumber,
          publishedAt:'2026-10-29T10:00:00.000Z',
          timezone:workspace.timezone,
          shifts:rows.filter(item=>item.revisionId===revision.revisionId).map(item=>({
            id:item.shiftId,localDate:item.localDate,
            startsAt:item.startsAt,endsAt:item.endsAt,shiftName:item.shiftTypeName,
            requiredCount:item.requiredCount,assignments:item.assignments,
            warningCodes:item.warningCodes,
          })),
          temporaryStaffing:[],notice:'Application publication is not institutional administrative approval.' }));
      return;
    }
    if (format==='xlsx') {
      const filename=`nobet-cizelgesi-r${revision.revisionNumber}.xlsx`;
      response.writeHead(200,{...secureHeaders,
        'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition':`attachment; filename="${filename}"`})
        .end(Buffer.from([0x50,0x4b,0x03,0x04,0x14,0x00,0x00,0x00]));
      return;
    }
    const paper=url.searchParams.get('paper')??'A4';
    const layout=url.searchParams.get('layout')??'detail';
    if (!['A4','A3'].includes(paper) || !['detail','matrix'].includes(layout)) {
      response.writeHead(400).end(JSON.stringify({status:400,code:'VALIDATION_FAILED'})); return;
    }
    const filename=`nobet-cizelgesi-r${revision.revisionNumber}-${paper.toLowerCase()}-${layout}.pdf`;
    response.writeHead(200,{...secureHeaders,'content-type':'application/pdf',
      'content-disposition':`attachment; filename="${filename}"`})
      .end(Buffer.from(`%PDF-1.7\n% Synthetic revision ${revision.revisionNumber}; test bytes only\n`));
    return;
  }
  const schedulePdfMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions\/([^/]+)\/pdf$/);
  const scheduleXlsxMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/schedules\/([^/]+)\/revisions\/([^/]+)\/xlsx$/);
  if ((schedulePdfMatch || scheduleXlsxMatch) && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) { response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' })); return; }
    const match = schedulePdfMatch ?? scheduleXlsxMatch!;
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === match[1]);
    if (!workspace) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
    if (workspace.role === 'VIEWER') { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_PERMISSION_DENIED' })); return; }
    const revision = (calendarsByWorkspace.get(workspace.id) ?? []).find((item) => item.scheduleId === match[2] && item.revisionId === match[3]);
    if (!revision) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'SCHEDULE_REVISION_NOT_FOUND' })); return; }
    if (scheduleXlsxMatch) {
      const name = `nobet-cizelgesi-r${revision.revisionNumber}.xlsx`;
      response.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${name}"` })
        .end(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]));
      return;
    }
    const name = `nobet-cizelgesi-r${revision.revisionNumber}-${url.searchParams.get('paper')?.toLowerCase() ?? 'a4'}-${url.searchParams.get('layout') ?? 'detail'}.pdf`;
    response.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"` })
      .end(Buffer.from(`%PDF-1.7\n% synthetic export for ${revision.revisionId}\n`));
    return;
  }
  if (calendarMatch && request.method === 'GET') {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === calendarMatch[1]);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    if (workspace.unitName === 'API Hatası Birimi' && !failedCalendarRequests.has(workspace.id)) {
      failedCalendarRequests.add(workspace.id);
      response.writeHead(503).end(JSON.stringify({ status: 503, code: 'SERVICE_UNAVAILABLE', correlationId: 'calendar-e2e-correlation' }));
      return;
    }
    const year = Number(url.searchParams.get('year'));
    const month = Number(url.searchParams.get('month'));
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      response.writeHead(400).end(JSON.stringify({ status: 400, code: 'VALIDATION_FAILED' }));
      return;
    }
    if (workspace.unitName === 'Yavaş Birim') await new Promise((resolve) => setTimeout(resolve, 700));
    const items = (calendarsByWorkspace.get(workspace.id) ?? []).filter((item) => {
      const [itemYear, itemMonth] = item.localDate.split('-').map(Number);
      return itemYear === year && itemMonth === month;
    });
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const personnel = (employeesByWorkspace.get(workspace.id) ?? [])
      .filter((employee) => employee.active)
      .map(({ id, fullName, active }) => ({ id, fullName, active }));
    const holidays = (holidaysByWorkspace.get(workspace.id) ?? [])
      .filter((holiday) => holiday.active && holiday.date.startsWith(`${monthKey}-`))
      .map(({ date, name }) => ({ date, name }));
    const schedulesById = new Map<string, MockCalendarItem[]>();
    for (const item of (calendarsByWorkspace.get(workspace.id) ?? []).filter((row) => {
      const [itemYear, itemMonth] = row.localDate.split('-').map(Number);
      return itemYear === year && itemMonth === month;
    })) schedulesById.set(item.scheduleId, [...(schedulesById.get(item.scheduleId) ?? []), item]);
    const schedules = [...schedulesById.values()].map((scheduleRows) => [...scheduleRows].sort((a, b) => b.revisionNumber - a.revisionNumber)[0]!).map((item) => ({
      scheduleId: item.scheduleId, scheduleName: item.scheduleName, departmentId: item.departmentId,
      departmentName: item.departmentName, revisionId: item.revisionId, revisionNumber: item.revisionNumber,
      revisionStatus: item.revisionStatus, revisionVersion: item.revisionVersion,
    }));
    response.writeHead(200).end(JSON.stringify({ workspaceId: workspace.id, timezone: workspace.timezone, year, month, schedules, personnel, holidays, items }));
    return;
  }
  const leaveMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/leave-requests(?:\/([^/]+)(?:\/(decision))?)?$/);
  const availabilityMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/availability(?:\/([^/]+))?$/);
  if (leaveMatch || availabilityMatch) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspaceId = (leaveMatch ?? availabilityMatch)![1];
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === workspaceId);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const canManage = workspace.role === 'OWNER' || workspace.role === 'SCHEDULER';
    const periodMatches = (item: { startsAt: string; endsAt: string }) => {
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      return (!from || new Date(item.endsAt).getTime() > new Date(from).getTime())
        && (!to || new Date(item.startsAt).getTime() < new Date(to).getTime());
    };
    if (leaveMatch) {
      const leaves = leavesByWorkspace.get(workspaceId) ?? [];
      const id = leaveMatch[2];
      if (request.method === 'GET' && !id) {
        response.writeHead(200).end(JSON.stringify(leaves.filter((item) => periodMatches(item)
          && (!url.searchParams.get('employeeId') || item.employeeId === url.searchParams.get('employeeId'))
          && (!url.searchParams.get('status') || item.status === url.searchParams.get('status')))));
        return;
      }
      if (request.method === 'POST' && !id) {
        if (!canManage) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
        const employee = employeesByWorkspace.get(workspaceId)?.find((item) => item.id === body.employeeId && item.active);
        if (!employee) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EMPLOYEE_NOT_FOUND' })); return; }
        const startsAt = new Date(String(body.startsAt)).getTime();
        const endsAt = new Date(String(body.endsAt)).getTime();
        if (leaves.some((item) => item.employeeId === employee.id && item.status !== 'REJECTED' && startsAt < new Date(item.endsAt).getTime() && new Date(item.startsAt).getTime() < endsAt)) {
          response.writeHead(409).end(JSON.stringify({ status: 409, code: 'LEAVE_PERIOD_CONFLICT' }));
          return;
        }
        const leave: MockLeave = { id: randomUUID(), employeeId: employee.id, employee: { id: employee.id, fullName: employee.fullName }, startsAt: String(body.startsAt), endsAt: String(body.endsAt), leaveType: body.leaveType as MockLeave['leaveType'], status: 'REQUESTED' };
        leaves.push(leave);
        leavesByWorkspace.set(workspaceId, leaves);
        response.writeHead(201).end(JSON.stringify(leave));
        return;
      }
      if (request.method === 'PATCH' && id && leaveMatch[3] === 'decision') {
        if (!canManage) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
        const leave = leaves.find((item) => item.id === id);
        if (!leave) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'LEAVE_REQUEST_NOT_FOUND' })); return; }
        if (leave.status !== 'REQUESTED') { response.writeHead(409).end(JSON.stringify({ status: 409, code: 'LEAVE_REQUEST_ALREADY_DECIDED' })); return; }
        leave.status = body.status as MockLeave['status'];
        response.writeHead(200).end(JSON.stringify(leave));
        return;
      }
    }
    if (availabilityMatch) {
      const records = availabilityByWorkspace.get(workspaceId) ?? [];
      const id = availabilityMatch[2];
      if (request.method === 'GET' && id === 'solver-input') {
        response.writeHead(200).end(JSON.stringify({ schemaVersion: '1.0', tenantId: workspaceId, from: url.searchParams.get('from'), to: url.searchParams.get('to'), employees: [], approvedAbsences: [], unavailablePeriods: [], preferences: [] }));
        return;
      }
      if (request.method === 'GET' && !id) {
        response.writeHead(200).end(JSON.stringify(records.filter((item) => periodMatches(item)
          && (!url.searchParams.get('employeeId') || item.employeeId === url.searchParams.get('employeeId'))
          && (!url.searchParams.get('kind') || item.kind === url.searchParams.get('kind')))));
        return;
      }
      if (request.method === 'POST' && !id) {
        if (!canManage) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
        const employee = employeesByWorkspace.get(workspaceId)?.find((item) => item.id === body.employeeId && item.active);
        if (!employee) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EMPLOYEE_NOT_FOUND' })); return; }
        const kind = body.kind as MockAvailability['kind'];
        const startsAt = new Date(String(body.startsAt)).getTime();
        const endsAt = new Date(String(body.endsAt)).getTime();
        if (records.some((item) => item.employeeId === employee.id && item.kind === kind
          && (kind !== 'PREFERENCE' || item.preferenceCode === body.preferenceCode)
          && startsAt < new Date(item.endsAt).getTime() && new Date(item.startsAt).getTime() < endsAt)) {
          response.writeHead(409).end(JSON.stringify({ status: 409, code: 'AVAILABILITY_PERIOD_CONFLICT' }));
          return;
        }
        const record: MockAvailability = { id: randomUUID(), employeeId: employee.id, employee: { id: employee.id, fullName: employee.fullName }, startsAt: String(body.startsAt), endsAt: String(body.endsAt), kind, preferenceCode: kind === 'PREFERENCE' ? body.preferenceCode as MockAvailability['preferenceCode'] : null, weight: kind === 'PREFERENCE' ? Number(body.weight) : null };
        records.push(record);
        availabilityByWorkspace.set(workspaceId, records);
        response.writeHead(201).end(JSON.stringify(record));
        return;
      }
      if (request.method === 'DELETE' && id) {
        if (!canManage) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
        const index = records.findIndex((item) => item.id === id);
        if (index < 0) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'AVAILABILITY_NOT_FOUND' })); return; }
        records.splice(index, 1);
        response.writeHead(200).end(JSON.stringify({ deleted: true }));
        return;
      }
    }
  }
  const shiftTypeMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/shift-types(?:\/([^/]+)(?:\/(active))?)?$/);
  const shiftRuleMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/shift-needs\/rules(?:\/([^/]+)(?:\/(active))?)?$/);
  const holidayMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/holidays(?:\/([^/]+)(?:\/(active))?)?$/);
  const dailyNeedsMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/shift-plan\/daily-needs$/);
  if (shiftTypeMatch || shiftRuleMatch || holidayMatch || dailyNeedsMatch) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspaceId = (shiftTypeMatch ?? shiftRuleMatch ?? holidayMatch ?? dailyNeedsMatch)![1];
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === workspaceId);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const canManage = workspace.role === 'OWNER' || workspace.role === 'SCHEDULER';
    const shiftTypes = shiftTypesByWorkspace.get(workspaceId) ?? [];
    const rules = shiftRulesByWorkspace.get(workspaceId) ?? [];
    const holidays = holidaysByWorkspace.get(workspaceId) ?? [];
    const missing = (code: string, status = 404) => response.writeHead(status).end(JSON.stringify({ status, code }));
    if (shiftTypeMatch) {
      const id = shiftTypeMatch[2];
      const type = id ? shiftTypes.find((item) => item.id === id) : undefined;
      if (id && !type) { missing('SHIFT_TYPE_NOT_FOUND'); return; }
      if (request.method === 'GET' && !id) { response.writeHead(200).end(JSON.stringify(shiftTypes)); return; }
      if (!canManage) { missing('WORKSPACE_ACCESS_DENIED', 403); return; }
      if (request.method === 'POST' && !id) {
        if (shiftTypes.some((item) => item.code === String(body.code).toUpperCase())) { missing('SHIFT_TYPE_CODE_CONFLICT', 409); return; }
        const item: MockShiftType = { id: randomUUID(), code: String(body.code).toUpperCase(), name: String(body.name), startMinute: Number(body.startMinute), durationMinutes: Number(body.durationMinutes), period: body.period as MockShiftType['period'], active: true };
        shiftTypes.push(item); response.writeHead(201).end(JSON.stringify(item)); return;
      }
      if (request.method === 'PATCH' && id && type && shiftTypeMatch[3] === 'active') {
        type.active = Boolean(body.active); response.writeHead(200).end(JSON.stringify(type)); return;
      }
      if (request.method === 'PATCH' && id && type && !shiftTypeMatch[3]) {
        type.code = String(body.code).toUpperCase(); type.name = String(body.name); type.startMinute = Number(body.startMinute); type.durationMinutes = Number(body.durationMinutes); type.period = body.period as MockShiftType['period'];
        response.writeHead(200).end(JSON.stringify(type)); return;
      }
    }
    if (shiftRuleMatch) {
      const id = shiftRuleMatch[2];
      const rule = id ? rules.find((item) => item.id === id) : undefined;
      if (id && !rule) { missing('SHIFT_NEED_RULE_NOT_FOUND'); return; }
      if (request.method === 'GET' && !id) { response.writeHead(200).end(JSON.stringify(rules)); return; }
      if (!canManage) { missing('WORKSPACE_ACCESS_DENIED', 403); return; }
      if (request.method === 'POST' && !id) {
        const type = shiftTypes.find((item) => item.id === body.shiftTypeId && item.active);
        if (!type) { missing('SHIFT_TYPE_NOT_FOUND'); return; }
        const weekday = body.weekday === undefined ? null : Number(body.weekday);
        const skill = body.requiredSkillCode ? String(body.requiredSkillCode).toUpperCase() : null;
        if (rules.some((item) => item.shiftTypeId === type.id && item.dayType === body.dayType && item.weekday === weekday && item.profession === body.profession && item.requiredSkillCode === skill)) { missing('SHIFT_NEED_RULE_EXISTS', 409); return; }
        const item: MockShiftNeedRule = { id: randomUUID(), shiftTypeId: type.id, dayType: body.dayType as MockShiftNeedRule['dayType'], weekday, requiredCount: Number(body.requiredCount), profession: body.profession as Employee['profession'], requiredSkillCode: skill, active: true, shiftType: type };
        rules.push(item); response.writeHead(201).end(JSON.stringify(item)); return;
      }
      if (request.method === 'PATCH' && id && rule && shiftRuleMatch[3] === 'active') {
        rule.active = Boolean(body.active); response.writeHead(200).end(JSON.stringify(rule)); return;
      }
    }
    if (holidayMatch) {
      const id = holidayMatch[2];
      const holiday = id ? holidays.find((item) => item.id === id) : undefined;
      if (id && !holiday) { missing('WORKSPACE_HOLIDAY_NOT_FOUND'); return; }
      if (request.method === 'GET' && !id) { response.writeHead(200).end(JSON.stringify(holidays)); return; }
      if (!canManage) { missing('WORKSPACE_ACCESS_DENIED', 403); return; }
      if (request.method === 'POST' && !id) {
        if (holidays.some((item) => item.date === body.date)) { missing('WORKSPACE_HOLIDAY_EXISTS', 409); return; }
        const item: MockHoliday = { id: randomUUID(), date: String(body.date), name: String(body.name), active: true };
        holidays.push(item); response.writeHead(201).end(JSON.stringify(item)); return;
      }
      if (request.method === 'PATCH' && id && holiday && holidayMatch[3] === 'active') {
        holiday.active = Boolean(body.active); response.writeHead(200).end(JSON.stringify(holiday)); return;
      }
    }
    if (dailyNeedsMatch && request.method === 'GET') {
      const from = url.searchParams.get('from') ?? '';
      const to = url.searchParams.get('to') ?? '';
      const start = new Date(`${from}T00:00:00Z`);
      const end = new Date(`${to}T00:00:00Z`);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end || (end.getTime() - start.getTime()) / 86_400_000 > 92) { missing('SHIFT_PLAN_DATE_RANGE_INVALID', 400); return; }
      const activeRules = rules.filter((item) => item.active && item.shiftType.active);
      const activeHolidayDates = new Set(holidays.filter((item) => item.active).map((item) => item.date));
      const items: Array<{ localDate: string; timezone: string; isHoliday: boolean; ruleId: string; shiftType: MockShiftType; requiredCount: number; profession: Employee['profession']; requiredSkillCode: string | null; dayType: MockShiftNeedRule['dayType'] }> = [];
      for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
        const localDate = date.toISOString().slice(0, 10);
        const isHoliday = activeHolidayDates.has(localDate);
        const isoWeekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
        const regularType = isoWeekday >= 6 ? 'WEEKEND' : 'WEEKDAY';
        const holidayRules = isHoliday ? activeRules.filter((item) => item.dayType === 'HOLIDAY') : [];
        const matching = holidayRules.length ? holidayRules : activeRules.filter((item) => item.dayType === regularType);
        const specifics = new Set(matching.filter((item) => item.weekday === isoWeekday).map((item) => `${item.shiftTypeId}/${item.profession}/${item.requiredSkillCode ?? ''}`));
        for (const item of matching) {
          if (item.weekday !== null && item.weekday !== isoWeekday) continue;
          if (item.weekday === null && specifics.has(`${item.shiftTypeId}/${item.profession}/${item.requiredSkillCode ?? ''}`)) continue;
          items.push({ localDate, timezone: workspace.timezone, isHoliday, ruleId: item.id, shiftType: item.shiftType, requiredCount: item.requiredCount, profession: item.profession, requiredSkillCode: item.requiredSkillCode, dayType: item.dayType });
        }
      }
      items.sort((left, right) => left.localDate.localeCompare(right.localDate) || left.shiftType.startMinute - right.shiftType.startMinute || (left.profession ?? '').localeCompare(right.profession ?? ''));
      response.writeHead(200).end(JSON.stringify({ from, to, timezone: workspace.timezone, items }));
      return;
    }
  }
  const ruleSetMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/rule-set(?:\/(versions))?$/);
  if (ruleSetMatch && ['GET', 'POST'].includes(request.method ?? '')) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspaceId = ruleSetMatch[1];
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === workspaceId);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const versions = ruleVersionsByWorkspace.get(workspaceId) ?? [];
    if (request.method === 'GET' && !ruleSetMatch[2]) {
      response.writeHead(200).end(JSON.stringify({ current: versions.at(-1) ?? null }));
      return;
    }
    if (request.method === 'GET' && ruleSetMatch[2]) {
      response.writeHead(200).end(JSON.stringify({ items: [...versions].sort((left, right) => right.version - left.version) }));
      return;
    }
    if (workspace.role === 'VIEWER') {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const snapshot = body as unknown as MockRuleSnapshot;
    const validSnapshot = Number.isInteger(snapshot.minimumRestMinutes)
      && snapshot.minimumRestMinutes >= 0 && snapshot.minimumRestMinutes <= 4320
      && Number.isInteger(snapshot.maximumWorkMinutesPerRolling7Days)
      && snapshot.maximumWorkMinutesPerRolling7Days >= 60 && snapshot.maximumWorkMinutesPerRolling7Days <= 10080
      && Number.isInteger(snapshot.maximumConsecutiveShiftDays)
      && snapshot.maximumConsecutiveShiftDays >= 1 && snapshot.maximumConsecutiveShiftDays <= 14
      && Number.isInteger(snapshot.fairnessWeights?.weekend) && snapshot.fairnessWeights.weekend >= 0 && snapshot.fairnessWeights.weekend <= 100
      && Number.isInteger(snapshot.fairnessWeights?.night) && snapshot.fairnessWeights.night >= 0 && snapshot.fairnessWeights.night <= 100
      && Number.isInteger(snapshot.fairnessWeights?.holiday) && snapshot.fairnessWeights.holiday! >= 0 && snapshot.fairnessWeights.holiday! <= 100
      && Number.isInteger(snapshot.fairnessWeights?.preference) && snapshot.fairnessWeights.preference! >= 0 && snapshot.fairnessWeights.preference! <= 100
      && Array.isArray(snapshot.requiredQualifications);
    if (!validSnapshot) {
      response.writeHead(400).end(JSON.stringify({ status: 400, code: 'RULE_SET_SNAPSHOT_INVALID' }));
      return;
    }
    const version: MockRuleSetVersion = {
      id: randomUUID(), ruleSetId: `ruleset-${workspaceId}`, organizationId: workspaceId,
      version: versions.length + 1, schemaVersion: 2,
      checksum: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
      snapshot: JSON.parse(JSON.stringify(snapshot)) as MockRuleSnapshot,
      createdBy: 'mock-actor', createdAt: new Date().toISOString(),
    };
    versions.push(version);
    ruleVersionsByWorkspace.set(workspaceId, versions);
    response.writeHead(201).end(JSON.stringify(version));
    return;
  }
  const temporaryMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/temporary-staffing\/(?:people(?:\/([^/]+)(?:\/(requests))?)?|requests\/([^/]+)\/(confirm|cancel))$/);
  if (temporaryMatch) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const session = sessionsByAccess.get(token);
    if (!session || session.accessExpiresAt.getTime() <= Date.now()) {
      response.writeHead(401).end(JSON.stringify({ status: 401, code: 'AUTH_REQUIRED' }));
      return;
    }
    const workspace = (workspaces.get(token) ?? []).find((item) => item.id === temporaryMatch[1]);
    if (!workspace) {
      response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' }));
      return;
    }
    const canManage = workspace.role === 'OWNER' || workspace.role === 'SCHEDULER';
    const people = temporaryPeopleByWorkspace.get(workspace.id) ?? [];
    const personId = temporaryMatch[2];
    const requestId = temporaryMatch[4];
    const action = temporaryMatch[5];
    const person = personId ? people.find((item) => item.id === personId) : undefined;
    if (personId && !person) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'EXTERNAL_PERSON_NOT_FOUND' })); return; }
    if (request.method === 'GET' && !personId && !requestId) {
      response.writeHead(200).end(JSON.stringify({ items: people }));
      return;
    }
    if (!canManage) { response.writeHead(403).end(JSON.stringify({ status: 403, code: 'WORKSPACE_ACCESS_DENIED' })); return; }
    const validRequest = (input: Record<string, unknown>) => {
      const startsAt = new Date(String(input.startsAt)).getTime();
      const endsAt = new Date(String(input.endsAt)).getTime();
      return typeof input.sourceUnitLabel === 'string' && input.sourceUnitLabel.trim().length >= 2
        && Number.isFinite(startsAt) && Number.isFinite(endsAt) && endsAt > startsAt && endsAt - startsAt <= 93 * 86_400_000
        && ['EMERGENCY_COVER', 'SURGE_COVER', 'OTHER'].includes(String(input.reason));
    };
    const makeRequest = (externalPersonId: string): MockTemporaryRequest => ({
      id: randomUUID(), externalPersonId, sourceUnitLabel: String(body.sourceUnitLabel), startsAt: String(body.startsAt), endsAt: String(body.endsAt),
      reason: body.reason as MockTemporaryRequest['reason'], status: 'UNVERIFIED_EXTERNAL', manuallyConfirmedBy: null, manuallyConfirmedAt: null,
      verificationWarning: mockTemporaryWarning('UNVERIFIED_EXTERNAL'),
    });
    if (request.method === 'POST' && !personId && !requestId) {
      if (typeof body.displayName !== 'string' || body.displayName.trim().length < 2 || body.displayName.trim().length > 120 || !validRequest(body)) {
        response.writeHead(400).end(JSON.stringify({ status: 400, code: 'TEMPORARY_PERIOD_INVALID' })); return;
      }
      const createdPerson: MockExternalPerson = { id: randomUUID(), displayName: body.displayName.trim(), requests: [] };
      createdPerson.requests.push(makeRequest(createdPerson.id));
      people.push(createdPerson);
      temporaryPeopleByWorkspace.set(workspace.id, people);
      response.writeHead(201).end(JSON.stringify(createdPerson));
      return;
    }
    if (request.method === 'POST' && person && temporaryMatch[3] === 'requests' && !requestId) {
      if (!validRequest(body)) { response.writeHead(400).end(JSON.stringify({ status: 400, code: 'TEMPORARY_PERIOD_INVALID' })); return; }
      const created = makeRequest(person.id); person.requests.push(created);
      response.writeHead(201).end(JSON.stringify(created));
      return;
    }
    if (request.method === 'POST' && requestId && action) {
      const match = people.flatMap((item) => item.requests).find((item) => item.id === requestId);
      if (!match) { response.writeHead(404).end(JSON.stringify({ status: 404, code: 'TEMPORARY_REQUEST_NOT_FOUND' })); return; }
      if ((action === 'confirm' && match.status !== 'UNVERIFIED_EXTERNAL') || match.status === 'CANCELLED') {
        response.writeHead(409).end(JSON.stringify({ status: 409, code: 'TEMPORARY_REQUEST_TRANSITION_INVALID' })); return;
      }
      if (action === 'confirm') { match.status = 'MANUALLY_CONFIRMED'; match.manuallyConfirmedBy = 'mock-manager'; match.manuallyConfirmedAt = new Date().toISOString(); }
      else match.status = 'CANCELLED';
      match.verificationWarning = mockTemporaryWarning(match.status);
      response.writeHead(200).end(JSON.stringify(match));
      return;
    }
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
        profession: body.jobCategoryId ? null : body.profession as Employee['profession'],
        ...(body.jobCategoryId ? { jobCategoryId: String(body.jobCategoryId), jobCategory: jobCategoriesByWorkspace.get(workspace.id)?.find(item => item.id === body.jobCategoryId) ?? null } : {}),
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
      if (typeof body.jobCategoryId === 'string') {
        employee.profession = null;
        employee.jobCategoryId = body.jobCategoryId;
        employee.jobCategory = jobCategoriesByWorkspace.get(workspace.id)?.find(item => item.id === body.jobCategoryId) ?? null;
      }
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
