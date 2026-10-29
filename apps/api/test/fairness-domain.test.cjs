const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateFairnessReport }=require('../dist/modules/scheduling/domain/fairness-report');
const weights={totalShiftWeight:1,nightWeight:2,weekendWeight:2,holidayWeight:3,historyWeight:1};
const fixture=()=>({weights,holidayDates:['2026-10-29'],
  people:[{id:'a',fullName:'Ali',fte:1,historicalMinutes:720,active:true},{id:'b',fullName:'Banu',fte:0.5,historicalMinutes:0,active:true}],
  shifts:[
    {shiftId:'first',scheduleId:'s',revisionId:'r',startsAt:'2026-10-29T08:00:00Z',endsAt:'2026-10-29T20:00:00Z',localDate:'2026-10-29',shiftPeriod:'DAY',assignments:[{employeeId:'a',verificationStatus:'VERIFIED'}]},
    {scheduleId:'s',revisionId:'r',startsAt:'2026-10-30T20:00:00Z',endsAt:'2026-10-31T08:00:00Z',localDate:'2026-10-31',shiftPeriod:'NIGHT',assignments:[{employeeId:'b',verificationStatus:'VERIFIED'}]}
  ]});
test('minutes and categories reconcile with actual shifts',()=>{
  const r=calculateFairnessReport(fixture());
  assert.equal(r.totals.assignments,2);assert.equal(r.totals.minutes,1440);
  assert.equal(r.totals.night,1);assert.equal(r.totals.weekend,1);assert.equal(r.totals.holiday,1);
  assert.equal(r.rows.find(x=>x.employeeId==='a').targetMinutes,960);
  assert.equal(r.rows.find(x=>x.employeeId==='b').targetMinutes,480);
});
test('unverified external diagnostics never treated as verified',()=>{
  const f=fixture();f.shifts[0].warningCodes=['UNVERIFIED_EXTERNAL'];
  const r=calculateFairnessReport(f);
  assert.equal(r.rows.find(x=>x.employeeId==='a').verificationStatus,'UNVERIFIED');
});
test('duplicate shift-person pair is rejected',()=>{
  const f=fixture();f.shifts[0].assignments.push({employeeId:'a'});
  assert.throws(()=>calculateFairnessReport(f),/DUPLICATE_FAIRNESS_ASSIGNMENT/);
});

test('inactive assigned employee stays in totals, is not FTE target eligible',()=>{
  const f=fixture();
  f.people[1].active=false;
  const r=calculateFairnessReport(f);
  assert.equal(r.totals.assignments,2);
  assert.equal(r.totals.minutes,1440);
  const inactive=r.rows.find(x=>x.employeeId==='b');
  assert.equal(inactive.totalMinutes,720);
  assert.equal(inactive.targetMinutes,null);
  assert.equal(inactive.targetEligible,false);
  assert.equal(r.rows.find(x=>x.employeeId==='a').targetMinutes,1440);
});
test('same shift id cannot be counted twice even with different assignment rows',()=>{
  const f=fixture();
  f.shifts.push({...f.shifts[0],assignments:[{employeeId:'b',verificationStatus:'VERIFIED'}]});
  assert.throws(()=>calculateFairnessReport(f),/DUPLICATE_FAIRNESS_SHIFT/);
});
test('preference percentage is derived from matching saved time windows and shift type',()=>{
  const f=fixture();
  f.preferences=[
    {employeeId:'a',code:'DAY',startsAt:'2026-10-29T08:00:00Z',endsAt:'2026-10-29T20:00:00Z'},
    {employeeId:'a',code:'NIGHT',startsAt:'2026-10-29T08:00:00Z',endsAt:'2026-10-29T20:00:00Z'},
    {employeeId:'b',code:'WEEKEND',startsAt:'2026-10-31T00:00:00Z',endsAt:'2026-11-01T00:00:00Z'},
  ];
  const r=calculateFairnessReport(f);
  assert.equal(r.rows.find(x=>x.employeeId==='a').preferenceSatisfactionPercent,50);
  assert.equal(r.rows.find(x=>x.employeeId==='a').preferenceSatisfiedCount,1);
  assert.equal(r.rows.find(x=>x.employeeId==='b').preferenceSatisfactionPercent,100);
});
test('unknown assigned employee fails closed instead of silently losing totals',()=>{
  const f=fixture();f.shifts[0].assignments.push({employeeId:'missing',verificationStatus:'VERIFIED'});
  assert.throws(()=>calculateFairnessReport(f),/FAIRNESS_EMPLOYEE_MISSING/);
});
