const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

test('database rejects a person referencing a department belonging to another workspace', async () => {
  const prisma = new PrismaClient();
  try {
    const source = await prisma.organization.create({ data: { name: 'Test hospital A', unitName: 'ER' } });
    const destination = await prisma.organization.create({ data: { name: 'Test hospital B', unitName: 'ICU' } });
    const department = await prisma.department.create({
      data: { organizationId: source.id, name: 'ER ' + randomUUID() },
    });
    await assert.rejects(() => prisma.employee.create({
      data: {
        organizationId: destination.id,
        departmentId: department.id,
        fullName: 'Synthetic test employee',
        profession: 'NURSE',
      },
    }), (error) => error && (error.code === 'P2003' || error.code === 'P2014'));
  } finally {
    await prisma.$disconnect();
  }
});
