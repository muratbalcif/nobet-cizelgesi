import { BadRequestException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { SCHEDULE_CALENDAR_QUERY, ScheduleCalendarQuery } from './schedule-calendar-query.port';
import { calculateFairnessReport, FairnessShift, FairnessWeights, FairnessPreference } from '../domain/fairness-report';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';

const DEFAULT_WEIGHTS: FairnessWeights = {
  totalShiftWeight:1,nightWeight:2,weekendWeight:2,holidayWeight:3,historyWeight:1,
};

@Injectable()
export class ScheduleFairnessService {
  constructor(
    @Inject(SCHEDULE_CALENDAR_QUERY) private readonly calendar: ScheduleCalendarQuery,
    private readonly db: PrismaService,
  ) {}

  async readMonth(organizationId: string, year: number, month: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('FAIRNESS_RANGE_INVALID');
    }
    const snapshot = await this.calendar.readMonth(organizationId, year, month);
    const start = new Date(Date.UTC(year,month-1,1));
    const end = new Date(Date.UTC(year,month,1));
    const historyStart = new Date(start.getTime()-90*86400000);
    const shifts = snapshot.items as FairnessShift[];
    const assignedIds = [...new Set(shifts.flatMap(shift=>shift.assignments.map(a=>a.employeeId)))];
    const rulesetIds = [...new Set(snapshot.schedules.flatMap(s=>s.rulesetVersionId?[s.rulesetVersionId]:[]))];
    const published = await this.db.schedule.findMany({
      where:{organizationId,currentPublishedRevisionId:{not:null}},
      select:{currentPublishedRevisionId:true},
    });
    const currentPublishedIds=published.flatMap(s=>s.currentPublishedRevisionId?[s.currentPublishedRevisionId]:[]);

    const [people,history,rules,externalRequests,preferenceRows] = await Promise.all([
      this.db.employee.findMany({
        where:{organizationId,OR:[{active:true},{id:{in:assignedIds}}]},
        select:{id:true,fullName:true,fte:true,active:true,departmentId:true},
        orderBy:{fullName:'asc'},
      }),
      this.db.assignment.findMany({
        where:{organizationId,revisionId:{in:currentPublishedIds},shift:{startsAt:{gte:historyStart,lt:start}}},
        select:{employeeId:true,shiftId:true,revisionId:true,shift:{select:{startsAt:true,endsAt:true}}},
      }),
      this.db.ruleSetVersion.findMany({
        where:{organizationId,id:{in:rulesetIds}},
        select:{id:true,version:true,schemaVersion:true,snapshot:true,checksum:true},
      }),
      this.db.temporaryStaffingRequest.findMany({
        where:{organizationId,status:{not:'CANCELLED'},startsAt:{lt:end},endsAt:{gt:start}},
        select:{id:true,sourceUnitLabel:true,startsAt:true,endsAt:true,status:true,
          externalPerson:{select:{displayName:true}}},
      }),
      this.db.availability.findMany({
        where:{organizationId,kind:'PREFERENCE',startsAt:{lt:end},endsAt:{gt:start},
          employeeId:{in:assignedIds}},
        select:{employeeId:true,preferenceCode:true,startsAt:true,endsAt:true},
      }),
    ]);
    const historicalMinutes=new Map<string,number>();
    const historyKeys=new Set<string>();
    for(const h of history) {
      const key=JSON.stringify([h.revisionId,h.shiftId,h.employeeId]);
      if(historyKeys.has(key)) continue;
      historyKeys.add(key);
      historicalMinutes.set(h.employeeId,(historicalMinutes.get(h.employeeId)??0)+
        (h.shift.endsAt.getTime()-h.shift.startsAt.getTime())/60000);
    }
    const policyById=new Map(rules.map(version=>{
      try{return [version.id,verifyRuleSetVersion(version)] as const;}
      catch{throw new InternalServerErrorException('RULE_SET_CHECKSUM_INVALID');}
    }));
    if(policyById.size!==rulesetIds.length) {
      throw new InternalServerErrorException('FAIRNESS_RULESET_NOT_FOUND');
    }
    const preferences:FairnessPreference[]=preferenceRows.flatMap(p=>
      p.preferenceCode==='DAY'||p.preferenceCode==='NIGHT'||p.preferenceCode==='WEEKEND'
      ? [{employeeId:p.employeeId,code:p.preferenceCode,startsAt:p.startsAt.toISOString(),endsAt:p.endsAt.toISOString()}]
      : []);
    const missingPrefRows=preferenceRows.length-preferences.length;
    const holidayDates=snapshot.holidays.map(h=>h.date);
    const personRows=people.map(p=>({
      id:p.id,fullName:p.fullName,fte:Number(p.fte),historicalMinutes:historicalMinutes.get(p.id)??0,active:p.active,
      departmentId:p.departmentId,
    }));

    // A separate rule version and eligibility pool is used per schedule revision.
    // Do not apply the workspace's newest rule version to an older schedule.
    const byRevision=snapshot.schedules.map(schedule=>{
      const rule=schedule.rulesetVersionId?policyById.get(schedule.rulesetVersionId):undefined;
      const configured=rule?.snapshot.fairnessWeights;
      const weights:FairnessWeights={
        ...DEFAULT_WEIGHTS,
        nightWeight:configured?.night??DEFAULT_WEIGHTS.nightWeight,
        weekendWeight:configured?.weekend??DEFAULT_WEIGHTS.weekendWeight,
        holidayWeight:configured?.holiday??DEFAULT_WEIGHTS.holidayWeight,
      };
      const revisionShifts=shifts.filter(s=>s.scheduleId===schedule.scheduleId&&s.revisionId===schedule.revisionId);
      const revisionIds=new Set(revisionShifts.flatMap(s=>s.assignments.map(a=>a.employeeId)));
      const relevant=personRows.filter(p=>p.departmentId===schedule.departmentId||revisionIds.has(p.id));
      const relevantIds=new Set(relevant.map(p=>p.id));
      const report=calculateFairnessReport({
        people:relevant,shifts:revisionShifts,holidayDates,weights,
        preferences:preferences.filter(p=>relevantIds.has(p.employeeId)),
      });
      return {
        scheduleId:schedule.scheduleId,revisionId:schedule.revisionId,revisionNumber:schedule.revisionNumber,
        revisionStatus:schedule.revisionStatus,
        ruleSetVersion:rule?{id:rule.id,version:rule.version,schemaVersion:rule.schemaVersion}:null,
        weights,...report,
      };
    });

    // Shared totals use the calendar's exact selected assignments. An identical
    // schedule/revision/shift repeated in projection is an error, not another shift.
    const aggregate=calculateFairnessReport({
      people:personRows,shifts,holidayDates,preferences,weights:DEFAULT_WEIGHTS,
    });
    const uniqueVersionIds=[...new Set(byRevision.map(r=>r.ruleSetVersion?.id??'UNSET'))];
    return {
      workspaceId:organizationId,year,month,timezone:snapshot.timezone,
      ruleSetVersion:uniqueVersionIds.length===1?(byRevision[0]?.ruleSetVersion??null):null,
      revisionRefs:byRevision.map(r=>({scheduleId:r.scheduleId,revisionId:r.revisionId,
        revisionNumber:r.revisionNumber,revisionStatus:r.revisionStatus,ruleSetVersion:r.ruleSetVersion})),
      byRevision,
      // The overall summary has no meaningful shared policy when revisions differ.
      weights:uniqueVersionIds.length<=1?(byRevision[0]?.weights??DEFAULT_WEIGHTS):null,
      ...aggregate,
      scoring:{...aggregate.scoring,notes:'Aggregate score is descriptive with fixed reference weights. Compare policy-weighted scores within each byRevision group only.'},
      limitations:[
        ...(preferenceRows.length===0?['PREFERENCE_SATISFACTION_UNAVAILABLE']:[]),
        ...(missingPrefRows?['INVALID_PREFERENCES_IGNORED']:[]),
        'EXTERNAL_PERSON_STATS_UNVERIFIED','HISTORICAL_MINUTES_FROM_CURRENT_PUBLISHED_REVISIONS',
        'NOT_A_SOLVER_OBJECTIVE','DEFAULT_WEIGHTS_FOR_UNCONFIGURED_DIMENSIONS',
        ...(uniqueVersionIds.length>1?['MIXED_RULESET_VERSIONS']:[]),
      ],
      externalStaff:{
        category:'TEMPORARY_COVER',verificationStatus:'UNVERIFIED',
        rows:externalRequests.map(r=>({
          requestId:r.id,displayName:r.externalPerson.displayName,sourceUnitLabel:r.sourceUnitLabel,
          startsAt:r.startsAt.toISOString(),endsAt:r.endsAt.toISOString(),
          status:r.status,verificationStatus:'UNVERIFIED',
        })),
        note:'Temporary requests are separate; they are not proven roster assignments and are excluded from totals.',
      },
    };
  }
}
