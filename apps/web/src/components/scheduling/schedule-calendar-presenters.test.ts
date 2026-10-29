import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPersonnelMatrixRows,
  calendarDayMarkers,
  shiftPeriodLabel,
  unverifiedWarningLabel,
} from './schedule-calendar-presenters';
import { ScheduleCalendarItem, ScheduleCalendarPersonnel } from './schedule-calendar-types';

const personnel: ScheduleCalendarPersonnel[] = [
  { id: 'employee-1', fullName: 'Ayşe Hemşire', active: true },
  { id: 'employee-2', fullName: 'Mehmet Doktor', active: true },
];

const shifts: ScheduleCalendarItem[] = [
  {
    localDate: '2026-11-02', shiftId: 'day-shift', scheduleId: 'schedule-1', scheduleName: 'Kasım', departmentId: 'unit-1', departmentName: 'Acil',
    revisionId: 'revision-1', revisionNumber: 1, revisionVersion: 1, revisionStatus: 'PUBLISHED', startsAt: '2026-11-02T05:00:00.000Z', endsAt: '2026-11-02T13:00:00.000Z',
    shiftTypeId: 'day', shiftTypeName: 'Gündüz', shiftPeriod: 'DAY', requiredCount: 1,
    assignments: [{ employeeId: 'employee-1', fullName: 'Ayşe Hemşire', profession: 'NURSE', source: 'MANUAL', departmentName: 'Acil', skills: [], verificationStatus: 'VERIFIED' }],
    assignedCount: 1, openCount: 0, warningCodes: [],
  },
  {
    localDate: '2026-11-02', shiftId: 'night-shift', scheduleId: 'schedule-1', scheduleName: 'Kasım', departmentId: 'unit-1', departmentName: 'Acil',
    revisionId: 'revision-1', revisionNumber: 1, revisionVersion: 1, revisionStatus: 'PUBLISHED', startsAt: '2026-11-02T17:00:00.000Z', endsAt: '2026-11-03T05:00:00.000Z',
    shiftTypeId: 'night', shiftTypeName: 'Gece', shiftPeriod: 'NIGHT', requiredCount: 1,
    assignments: [{ employeeId: 'employee-2', fullName: 'Mehmet Doktor', profession: 'DOCTOR', source: 'GENERATED', departmentName: null, skills: [], verificationStatus: 'VERIFIED' }],
    assignedCount: 1, openCount: 0, warningCodes: ['UNVERIFIED_EXTERNAL'],
  },
];

test('calendar day markers name weekends and configured holidays without relying on color', () => {
  assert.deepEqual(calendarDayMarkers('2026-11-01', [{ date: '2026-11-01', name: 'Kurum Tatili' }]), {
    weekend: true,
    holidayName: 'Kurum Tatili',
    labels: ['Hafta sonu', 'Tatil: Kurum Tatili'],
  });
});

test('personnel matrix groups every daily assignment by employee and keeps unassigned cells empty', () => {
  const rows = buildPersonnelMatrixRows(personnel, ['2026-11-02', '2026-11-03'], shifts);
  assert.deepEqual(rows.map(({ personnel: person, shiftsByDate }) => ({
    id: person.id,
    dayShiftIds: shiftsByDate['2026-11-02'].map(({ shiftId }) => shiftId),
    nextDayShiftIds: shiftsByDate['2026-11-03'].map(({ shiftId }) => shiftId),
  })), [
    { id: 'employee-1', dayShiftIds: ['day-shift'], nextDayShiftIds: [] },
    { id: 'employee-2', dayShiftIds: ['night-shift'], nextDayShiftIds: [] },
  ]);
});

test('night and unverified external status have explicit labels', () => {
  assert.equal(shiftPeriodLabel('NIGHT'), 'Gece vardiyası');
  assert.equal(unverifiedWarningLabel('UNVERIFIED_EXTERNAL'), 'Doğrulanmamış dış görevlendirme');
});
