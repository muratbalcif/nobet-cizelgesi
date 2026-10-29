import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { SCHEDULE_CALENDAR_QUERY, ScheduleCalendarQuery } from './schedule-calendar-query.port';
import { calculateFairnessReport, FairnessShift, FairnessWeights } from '../domain/fairness-report';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';

const DEFAULT_WEIGHTS: FairnessWeights = {totalShiftWeight:1,nightWeight:2,weekendWeight:2,holidayWeight:3,historyWeight:1};

@Injectable()
export class ScheduleFairnessService {
  constructor(
    @Inject(SCHEDULE_CALENDAR_QUERY) private readonly calendar: ScheduleCalendarQuery,
    private readonly db: PrismaService,
  ) {}

  async readMonth(organizationId: string, year: number, month: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12)
      throw new BadRequestException('FAIRNESS_RANGE_INVALID');
    const snapshot = await this.calendar.readMonth(organizationId, year, month);
    const start = new Date(Date.UTC(year,month-1,1));
    const end = new Date(Date.UTC(year,month,1));
    const historyStart = new Date(start.getTime()-90*86400000);
    const published = await this.db.schedule.findMany({where:{organizationId,currentPublishedRevisionId:{not:null}},select:{currentPublishedRevisionId:true}});
    const publishedRevisionIds = published.flatMap(p=>p.currentPublishedRevisionId?[p.currentPublishedRevisionId]:[]);
    const [people, history, rules, externalRequests] = await Promise.all([
      this.db.employee.findMany({where:{organizationId,active:true},select:{id:true,fullName:true,fte:true},orderBy:{fullName:'asc'}}),
      this.db.assignment.findMany({
        where:{organizationId,
          revisionId:{in:publishedRevisionIds},
          shift:{startsAt:{gte:historyStart,lt:start}}},
        select:{employeeId:true,revisionId:true,shift:{select:{startsAt:true,endsAt:true}}}
      }),
      this.db.ruleSetVersion.findFirst({where:{organizationId},orderBy:{createdAt:'desc'},
        select:{id:true,version:true,schemaVersion:true,snapshot:true,checksum:true}}),
      this.db.temporaryStaffingRequest.findMany({where:{organizationId,status:{not:'CANCELLED'},startsAt:{lt:end},endsAt:{gt:start}},
        select:{id:true,sourceUnitLabel:true,startsAt:true,endsAt:true,status:true,externalPerson:{select:{displayName:true}}}}),
    ]);
    const historyMinutes=new Map<string,number>();
    const historyKeys=new Set<string>();
    for(const a of history) {
      const key=JSON.stringify([a.revisionId,a.employeeId,a.shift.startsAt.toISOString(),a.shift.endsAt.toISOString()]);
      if(historyKeys.has(key)) continue;
      historyKeys.add(key);
      historyMinutes.set(a.employeeId,(historyMinutes.get(a.employeeId)??0)+
        (a.shift.endsAt.getTime()-a.shift.startsAt.getTime())/60000);
    }
    // Only verified immutable rule versions may inform score interpretation.
    const verifiedRules=rules?verifyRuleSetVersion(rules):null;
    const policyWeights=verifiedRules?.snapshot.fairnessWeights;
    const weights:FairnessWeights={
      ...DEFAULT_WEIGHTS,
      nightWeight:policyWeights?.night??DEFAULT_WEIGHTS.nightWeight,
      weekendWeight:policyWeights?.weekend??DEFAULT_WEIGHTS.weekendWeight,
      holidayWeight:policyWeights?.holiday??DEFAULT_WEIGHTS.holidayWeight,
    };
    const shifts = (snapshot.items as FairnessShift[]);
    const result=calculateFairnessReport({people:people.map(p=>({id:p.id,fullName:p.fullName,fte:Number(p.fte),historicalMinutes:historyMinutes.get(p.id)??0})),
      shifts,holidayDates:snapshot.holidays.map(h=>h.date),weights});
    return { workspaceId:organizationId, year, month, timezone:snapshot.timezone,
      ruleSetVersion:verifiedRules ? {id:verifiedRules.id,version:verifiedRules.version,schemaVersion:verifiedRules.schemaVersion} : null,
      revisionRefs:snapshot.schedules.map(s=>({scheduleId:s.scheduleId,revisionId:s.revisionId,revisionNumber:s.revisionNumber,revisionStatus:s.revisionStatus})),
      weights, ...result,
      limitations:['PREFERENCE_SATISFACTION_UNAVAILABLE','EXTERNAL_PERSON_STATS_UNVERIFIED',
        'HISTORICAL_MINUTES_FROM_PUBLISHED_REVISIONS_ONLY','NOT_A_SOLVER_OBJECTIVE','HISTORY_ONLY_CURRENT_PUBLISHED_REVISIONS','DEFAULT_WEIGHTS_FOR_UNCONFIGURED_DIMENSIONS'],
      externalStaff:{category:'TEMPORARY_COVER',verificationStatus:'UNVERIFIED',rows:externalRequests.map(r=>({requestId:r.id,displayName:r.externalPerson.displayName,sourceUnitLabel:r.sourceUnitLabel,startsAt:r.startsAt.toISOString(),endsAt:r.endsAt.toISOString(),status:r.status,verificationStatus:'UNVERIFIED'})),
        note:'Temporary requests are shown separately; they are not proven roster assignments and are excluded from totals.'} };
  }
}
