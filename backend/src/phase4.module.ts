import { Module } from '@nestjs/common';
import { ExportsController } from './exports/exports.controller';
import { ExportsService } from './exports/exports.service';
import { MinutesModule } from './minutes/minutes.module';
import { PlanningController } from './planning/planning.controller';
import { PlanningService } from './planning/planning.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { ShadowController } from './shadow/shadow.controller';
import { ShadowService } from './shadow/shadow.service';
import { LocalStorage, STORAGE } from './storage/storage.service';

/** Analysis and sovereignty: plan versus reality, reports, shadow governance, encrypted export. */
@Module({
  imports: [MinutesModule],
  controllers: [PlanningController, ReportsController, ShadowController, ExportsController],
  providers: [PlanningService, ReportsService, ShadowService, ExportsService, { provide: STORAGE, useClass: LocalStorage }],
})
export class AnalysisModule {}
