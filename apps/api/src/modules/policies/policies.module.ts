import { Module } from '@nestjs/common';
import { RuleProfileService } from './application/rule-profile.service';
import { RuleProfileController } from './presentation/rule-profile.controller';
import { RULE_SET_PERSISTENCE } from './application/rule-set-persistence.port';
import { RuleSetService } from './application/rule-set.service';
import { PrismaRuleSetPersistence } from './infrastructure/prisma-rule-set-persistence';
import { RuleSetController } from './presentation/rule-set.controller';

@Module({
  controllers: [RuleSetController, RuleProfileController],
  providers: [RuleSetService, RuleProfileService, { provide: RULE_SET_PERSISTENCE, useClass: PrismaRuleSetPersistence }],
})
export class PoliciesModule {}
