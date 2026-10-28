const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

test('database rejects a person referencing a department belonging to another workspace', async () => {
  const prisma = new PrismaClient();
  const organizationIds = [];
  let departmentId;
  try {
    const source = await prisma.organization.create({ data: { name: 'Test hospital A', unitName: 'ER' } });
    organizationIds.push(source.id);
    const destination = await prisma.organization.create({ data: { name: 'Test hospital B', unitName: 'ICU' } });
    organizationIds.push(destination.id);
    const department = await prisma.department.create({
      data: { organizationId: source.id, name: 'ER ' + randomUUID() },
    });
    departmentId = department.id;
    await assert.rejects(() => prisma.employee.create({
      data: {
        organizationId: destination.id,
        departmentId: department.id,
        fullName: 'Synthetic test employee',
        profession: 'NURSE',
      },
    }), (error) => error && (error.code === 'P2003' || error.code === 'P2014'));
  } finally {
    if (departmentId) await prisma.department.deleteMany({ where: { id: departmentId } });
    await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
    await prisma.$disconnect();
  }
});
