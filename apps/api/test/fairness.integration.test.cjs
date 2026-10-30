const { test }=require('node:test');
const assert=require('node:assert/strict');
const { PrismaClient }=require('@prisma/client');
const { ScheduleFairnessService }=require('../dist/modules/scheduling/application/schedule-fairness.service');

test('fairness read is workspace-scoped and totals match calendar projection',async()=>{
  const db=new PrismaClient();
  const workspaceIds=[];
  try {
    const orgA=await db.organization.create({data:{name:'Synthetic fairness A',unitName:'ER'}});
    const orgB=await db.organization.create({data:{name:'Synthetic fairness B',unitName:'ER'}});
    workspaceIds.push(orgA.id,orgB.id);
    const a=await db.employee.create({data:{organizationId:orgA.id,fullName:'Synthetic A',profession:'NURSE',fte:1}});
    const b=await db.employee.create({data:{organizationId:orgB.id,fullName:'Synthetic B',profession:'NURSE',fte:1}});
    const calendar={
      readMonth:async organizationId=>({
        workspaceId:organizationId,timezone:'Europe/Istanbul',year:2026,month:10,
        schedules:[{scheduleId:'synthetic',departmentId:null,revisionId:'synthetic-rev',revisionNumber:1,revisionStatus:'DRAFT',rulesetVersionId:null}],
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
  }finally{
    if(workspaceIds.length){
      await db.employee.deleteMany({where:{organizationId:{in:workspaceIds}}});
      await db.department.deleteMany({where:{organizationId:{in:workspaceIds}}});
      await db.organization.deleteMany({where:{id:{in:workspaceIds}}});
    }
    await db.$disconnect();
  }
});

test('rule versions are resolved by revision, inactive assignment is counted, preferences come from DB',async()=>{
  const { checksumRuleSetSnapshot }=require('../dist/modules/policies/domain/rule-set-policy');
  const db=new PrismaClient();
  const org=await db.organization.create({data:{name:'Synthetic fairness versions',unitName:'Ward'}});
  try {
    const dept=await db.department.create({data:{organizationId:org.id,name:'Ward'}});
    const active=await db.employee.create({data:{organizationId:org.id,departmentId:dept.id,fullName:'Active Nurse',profession:'NURSE',fte:1,active:true}});
    const inactive=await db.employee.create({data:{organizationId:org.id,departmentId:dept.id,fullName:'Inactive Nurse',profession:'NURSE',fte:0.5,active:false}});
    const ruleset=await db.ruleSet.create({data:{organizationId:org.id}});
    const policy=(night)=>({
      minimumRestMinutes:600,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:4,
      fairnessWeights:{weekend:1,night,holiday:2,preference:1},requiredQualifications:[],
    });
    const v1=await db.ruleSetVersion.create({data:{organizationId:org.id,ruleSetId:ruleset.id,version:1,schemaVersion:2,
      snapshot:policy(3),checksum:checksumRuleSetSnapshot(policy(3),2),createdBy:'synthetic'}});
    const v2=await db.ruleSetVersion.create({data:{organizationId:org.id,ruleSetId:ruleset.id,version:2,schemaVersion:2,
      snapshot:policy(7),checksum:checksumRuleSetSnapshot(policy(7),2),createdBy:'synthetic'}});
    await db.availability.createMany({data:[
      {organizationId:org.id,employeeId:active.id,kind:'PREFERENCE',preferenceCode:'DAY',weight:3,
        startsAt:new Date('2026-10-20T08:00:00Z'),endsAt:new Date('2026-10-20T20:00:00Z')},
      {organizationId:org.id,employeeId:active.id,kind:'PREFERENCE',preferenceCode:'NIGHT',weight:3,
        startsAt:new Date('2026-10-20T08:00:00Z'),endsAt:new Date('2026-10-20T20:00:00Z')},
    ]});
    const calendar={readMonth:async()=>({
      workspaceId:org.id,timezone:'Europe/Istanbul',year:2026,month:10,
      schedules:[
        {scheduleId:'schedule-one',departmentId:dept.id,revisionId:'rev-one',revisionNumber:1,revisionStatus:'DRAFT',rulesetVersionId:v1.id},
        {scheduleId:'schedule-two',departmentId:dept.id,revisionId:'rev-two',revisionNumber:1,revisionStatus:'DRAFT',rulesetVersionId:v2.id},
      ],
      holidays:[],
      items:[
        {shiftId:'shift-one',scheduleId:'schedule-one',revisionId:'rev-one',localDate:'2026-10-20',
          startsAt:'2026-10-20T08:00:00Z',endsAt:'2026-10-20T20:00:00Z',shiftPeriod:'DAY',
          assignments:[{employeeId:active.id,verificationStatus:'VERIFIED'}]},
        {shiftId:'shift-two',scheduleId:'schedule-two',revisionId:'rev-two',localDate:'2026-10-21',
          startsAt:'2026-10-21T08:00:00Z',endsAt:'2026-10-21T20:00:00Z',shiftPeriod:'DAY',
          assignments:[{employeeId:inactive.id,verificationStatus:'VERIFIED'}]},
      ],
    })};
    const report=await new ScheduleFairnessService(calendar,db).readMonth(org.id,2026,10);
    assert.equal(report.totals.assignments,2);
    assert.equal(report.totals.minutes,1440);
    assert.equal(report.rows.find(p=>p.employeeId===inactive.id).totalMinutes,720);
    assert.equal(report.rows.find(p=>p.employeeId===inactive.id).targetMinutes,null);
    assert.equal(report.rows.find(p=>p.employeeId===active.id).targetMinutes,1440);
    assert.equal(report.rows.find(p=>p.employeeId===active.id).preferenceSatisfactionPercent,50);
    assert.equal(report.byRevision[0].ruleSetVersion.id,v1.id);
    assert.equal(report.byRevision[1].ruleSetVersion.id,v2.id);
    assert.equal(report.byRevision[0].weights.nightWeight,3);
    assert.equal(report.byRevision[1].weights.nightWeight,7);
    assert.equal(report.weights,null);
    assert.ok(report.limitations.includes('MIXED_RULESET_VERSIONS'));
  }finally{
    await db.availability.deleteMany({where:{organizationId:org.id}});
    await db.ruleSetVersion.deleteMany({where:{organizationId:org.id}});
    await db.ruleSet.deleteMany({where:{organizationId:org.id}});
    await db.employee.deleteMany({where:{organizationId:org.id}});
    await db.department.deleteMany({where:{organizationId:org.id}});
    await db.organization.delete({where:{id:org.id}});
    await db.$disconnect();
  }
});
