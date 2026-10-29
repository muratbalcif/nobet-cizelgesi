const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateFairnessReport }=require('../dist/modules/scheduling/domain/fairness-report');
const weights={totalShiftWeight:1,nightWeight:2,weekendWeight:2,holidayWeight:3,historyWeight:1};
const fixture=()=>({weights,holidayDates:['2026-10-29'],
  people:[{id:'a',fullName:'Ali',fte:1,historicalMinutes:720},{id:'b',fullName:'Banu',fte:0.5,historicalMinutes:0}],
  shifts:[
    {scheduleId:'s',revisionId:'r',startsAt:'2026-10-29T08:00:00Z',endsAt:'2026-10-29T20:00:00Z',localDate:'2026-10-29',shiftPeriod:'DAY',assignments:[{employeeId:'a',verificationStatus:'VERIFIED'}]},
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
