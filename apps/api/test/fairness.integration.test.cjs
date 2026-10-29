const { test }=require('node:test');
const assert=require('node:assert/strict');
const { PrismaClient }=require('@prisma/client');
const { ScheduleFairnessService }=require('../dist/modules/scheduling/application/schedule-fairness.service');

test('fairness read is workspace-scoped and totals match calendar projection',async()=>{
  const db=new PrismaClient();
  try {
    const orgA=await db.organization.create({data:{name:'Synthetic fairness A',unitName:'ER'}});
    const orgB=await db.organization.create({data:{name:'Synthetic fairness B',unitName:'ER'}});
    const a=await db.employee.create({data:{organizationId:orgA.id,fullName:'Synthetic A',profession:'NURSE',fte:1}});
    const b=await db.employee.create({data:{organizationId:orgB.id,fullName:'Synthetic B',profession:'NURSE',fte:1}});
    const calendar={
      readMonth:async organizationId=>({
        workspaceId:organizationId,timezone:'Europe/Istanbul',year:2026,month:10,
        schedules:[{scheduleId:'synthetic',revisionId:'synthetic-rev',revisionNumber:1,revisionStatus:'DRAFT'}],
        holidays:[],
        items:organizationId===orgA.id?[{
          scheduleId:'synthetic',revisionId:'synthetic-rev',
          shiftId:'day',localDate:'2026-10-20',startsAt:'2026-10-20T08:00:00Z',
          endsAt:'2026-10-20T20:00:00Z',shiftPeriod:'DAY',
          assignments:[{employeeId:a.id,verificationStatus:'VERIFIED'}]
        }]:[]
      })
    };
    const service=new ScheduleFairnessService(calendar,db);
    const resultA=await service.readMonth(orgA.id,2026,10);
    const resultB=await service.readMonth(orgB.id,2026,10);
    assert.equal(resultA.totals.minutes,720);
    assert.equal(resultA.totals.assignments,1);
    assert.equal(resultA.rows.length,1);
    assert.equal(resultA.rows[0].employeeId,a.id);
    assert.equal(resultB.totals.minutes,0);
    assert.equal(resultB.rows.length,1);
    assert.equal(resultB.rows[0].employeeId,b.id);
    assert.equal(resultB.rows.some(r=>r.employeeId===a.id),false);
  }finally{await db.$disconnect();}
});
