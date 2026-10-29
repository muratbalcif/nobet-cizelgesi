import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { SCHEDULE_CALENDAR_QUERY, ScheduleCalendarQuery } from './schedule-calendar-query.port';
import { calculateFairnessReport, FairnessShift, FairnessWeights } from '../domain/fairness-report';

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
    const [people, history, rules] = await Promise.all([
      this.db.employee.findMany({where:{organizationId,active:true},select:{id:true,fullName:true,fte:true},orderBy:{fullName:'asc'}}),
      this.db.assignment.findMany({
        where:{organizationId,
          revision:{status:'PUBLISHED',schedule:{currentPublishedRevisionId:{not:null}}},
          shift:{startsAt:{gte:historyStart,lt:start}}},
        select:{employeeId:true,revisionId:true,shift:{select:{startsAt:true,endsAt:true}}}
      }),
      this.db.ruleSetVersion.findFirst({where:{organizationId},orderBy:{createdAt:'desc'},
        select:{id:true,version:true,schemaVersion:true,snapshot:true}}),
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
    const ruleSnapshot = rules?.snapshot && typeof rules.snapshot==='object' && !Array.isArray(rules.snapshot)
      ? rules.snapshot as Record<string,unknown> : {};
    const sourceWeights=ruleSnapshot.fairness && typeof ruleSnapshot.fairness==='object' && !Array.isArray(ruleSnapshot.fairness)
      ? ruleSnapshot.fairness as Record<string,unknown> : {};
    const weights = Object.fromEntries(Object.entries(DEFAULT_WEIGHTS).map(([key, fallback]) =>
      [key,typeof sourceWeights[key]==='number' && Number.isFinite(sourceWeights[key]) && (sourceWeights[key] as number)>=0
        ? sourceWeights[key] : fallback])) as unknown as FairnessWeights;
    const shifts = (snapshot.items as FairnessShift[]);
    const result=calculateFairnessReport({people:people.map(p=>({id:p.id,fullName:p.fullName,fte:Number(p.fte),historicalMinutes:historyMinutes.get(p.id)??0})),
      shifts,holidayDates:snapshot.holidays.map(h=>h.date),weights});
    return { workspaceId:organizationId, year, month, timezone:snapshot.timezone,
      ruleSetVersion:rules ? {id:rules.id,version:rules.version,schemaVersion:rules.schemaVersion} : null,
      revisionRefs:snapshot.schedules.map(s=>({scheduleId:s.scheduleId,revisionId:s.revisionId,revisionNumber:s.revisionNumber,revisionStatus:s.revisionStatus})),
      weights, ...result,
      limitations:['PREFERENCE_SATISFACTION_UNAVAILABLE','EXTERNAL_PERSON_STATS_UNVERIFIED',
        'HISTORICAL_MINUTES_FROM_PUBLISHED_REVISIONS_ONLY','NOT_A_SOLVER_OBJECTIVE'],
      externalStaff:{category:'TEMPORARY_COVER',verificationStatus:'UNVERIFIED',rows:[],
        note:'External temporary records are not linked to verified shift assignments in this report.'} };
  }
}
