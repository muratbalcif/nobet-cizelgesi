import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../dist/modules/identity/domain/password.js';

const organizationId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f01';
const departmentId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f02';
const userId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f03';
const departmentName = 'Demo Servis';
const dayShiftTypeId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f04';
const nightShiftTypeId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f05';
const ruleSetId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f06';
const ruleSetVersionId = 'a2dc56f8-93b0-4a57-9f59-6da44e347f07';
const email = (process.env.STAGING_SEED_EMAIL ?? 'demo.owner@staging.invalid').trim().toLowerCase();
const password = process.env.STAGING_SEED_PASSWORD ?? '';

if (process.env.ALLOW_SYNTHETIC_STAGING_SEED !== 'true') {
  throw new Error('Set ALLOW_SYNTHETIC_STAGING_SEED=true to create the synthetic staging fixture.');
}
if (!email.endsWith('.invalid') || password.length < 20) {
  throw new Error('Seed requires a .invalid email and a password of at least 20 characters.');
}

const prisma = new PrismaClient();
try {
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { email },
      create: { id: userId, email, passwordHash, emailVerifiedAt: new Date() },
      update: { passwordHash, emailVerifiedAt: new Date() },
    });
    const user = await tx.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    await tx.organization.upsert({
      where: { id: organizationId },
      create: { id: organizationId, name: 'Sentetik Staging Kurumu', unitName: departmentName, timezone: 'Europe/Istanbul' },
      update: { name: 'Sentetik Staging Kurumu', unitName: departmentName, timezone: 'Europe/Istanbul' },
    });
    await tx.workspaceMembership.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId } },
      create: { userId: user.id, organizationId, role: 'OWNER', active: true },
      update: { role: 'OWNER', active: true },
    });
    await tx.department.upsert({
      where: { organizationId_name: { organizationId, name: departmentName } },
      create: { id: departmentId, organizationId, name: departmentName },
      update: {},
    });
    const department = await tx.department.findUniqueOrThrow({
      where: { organizationId_name: { organizationId, name: departmentName } },
      select: { id: true },
    });
    for (let index = 1; index <= 8; index += 1) {
      const id = `b2dc56f8-93b0-4a57-9f59-6da44e34${String(index).padStart(4, '0')}`;
      await tx.employee.upsert({
        where: { id_organizationId: { id, organizationId } },
        create: { id, organizationId, departmentId: department.id, fullName: `Demo Personel ${String(index).padStart(2, '0')}`, profession: 'NURSE', fte: 1, active: true },
        update: { departmentId: department.id, fullName: `Demo Personel ${String(index).padStart(2, '0')}`, profession: 'NURSE', fte: 1, active: true },
      });
    }
    const dayShift = await tx.shiftType.upsert({
      where: { organizationId_code: { organizationId, code: 'DEMO_DAY' } },
      create: { id: dayShiftTypeId, organizationId, code: 'DEMO_DAY', name: 'Gündüz (Demo)', startMinute: 480, durationMinutes: 480, period: 'DAY', active: true },
      update: { name: 'Gündüz (Demo)', startMinute: 480, durationMinutes: 480, period: 'DAY', active: true },
    });
    const nightShift = await tx.shiftType.upsert({
      where: { organizationId_code: { organizationId, code: 'DEMO_NIGHT' } },
      create: { id: nightShiftTypeId, organizationId, code: 'DEMO_NIGHT', name: 'Gece (Demo)', startMinute: 1200, durationMinutes: 720, period: 'NIGHT', active: true },
      update: { name: 'Gece (Demo)', startMinute: 1200, durationMinutes: 720, period: 'NIGHT', active: true },
    });
    for (const [shiftTypeId, ruleOffset] of [[dayShift.id, 0], [nightShift.id, 3]]) {
      for (const [dayType, dayIndex] of [['WEEKDAY', 1], ['WEEKEND', 2], ['HOLIDAY', 3]]) {
        const ruleId = `c2dc56f8-93b0-4a57-9f59-6da44e34${String(ruleOffset + dayIndex).padStart(4, '0')}`;
        await tx.shiftNeedRule.upsert({
          where: { id: ruleId },
          create: { id: ruleId, organizationId, shiftTypeId, dayType, requiredCount: 1, profession: 'NURSE', active: true },
          update: { shiftTypeId, dayType, requiredCount: 1, profession: 'NURSE', active: true },
        });
      }
    }
    const snapshot = {
      minimumRestMinutes: 660,
      maximumWorkMinutesPerRolling7Days: 2400,
      maximumConsecutiveShiftDays: 5,
      fairnessWeights: { weekend: 10, night: 10, holiday: 10, preference: 5 },
      requiredQualifications: [],
    };
    const checksum = createHash('sha256').update(JSON.stringify(snapshot), 'utf8').digest('hex');
    await tx.ruleSet.upsert({
      where: { organizationId },
      create: { id: ruleSetId, organizationId, currentVersion: 1 },
      update: {},
    });
    await tx.ruleSetVersion.upsert({
      where: { id: ruleSetVersionId },
      create: { id: ruleSetVersionId, organizationId, ruleSetId, version: 1, schemaVersion: 2, checksum, snapshot, createdBy: user.id },
      update: {},
    });
    const seedEventId = `staging-seed:v1:${organizationId}`;
    await tx.auditEvent.upsert({
      where: { eventId: seedEventId },
      create: {
        eventId: seedEventId, actorId: user.id, organizationId, action: 'STAGING_SYNTHETIC_SEED',
        aggregateType: 'Workspace', aggregateId: organizationId, correlationId: seedEventId, requestId: seedEventId,
        payload: { synthetic: true, employeeCount: 8, shiftTypeCount: 2 },
      },
      update: {},
    });
    await tx.outboxEvent.upsert({
      where: { eventId: seedEventId },
      create: {
        eventId: seedEventId, organizationId, aggregateType: 'Workspace', aggregateId: organizationId,
        eventType: 'StagingSyntheticSeedCreated', payload: { synthetic: true, employeeCount: 8, shiftTypeCount: 2 },
        correlationId: seedEventId, requestId: seedEventId,
      },
      update: {},
    });
  });
  console.log(JSON.stringify({ status: 'seeded', synthetic: true, email, workspaceId: organizationId }));
} finally {
  await prisma.$disconnect();
}
