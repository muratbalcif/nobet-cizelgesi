import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { SnapshotAuditContext } from '../application/solver-snapshot.port';
import { verifyGenericRuleProfileV3 } from '../../policies/domain/generic-rule-profile-v3';
import { buildSolverInputSnapshotV3 } from '../domain/solver-input-snapshot-v3';
import { encryptSnapshot } from './solver-snapshot-cryptography';
