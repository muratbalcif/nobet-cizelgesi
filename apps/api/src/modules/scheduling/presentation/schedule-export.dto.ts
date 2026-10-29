import { IsIn, IsOptional } from 'class-validator';
import { ScheduleExportLayout, ScheduleExportPaper } from '../application/schedule-export.port';

export class ScheduleExportQueryDto {
  @IsOptional() @IsIn(['A4', 'A3']) paper: ScheduleExportPaper = 'A4';
  @IsOptional() @IsIn(['detail', 'matrix']) layout: ScheduleExportLayout = 'detail';
}
