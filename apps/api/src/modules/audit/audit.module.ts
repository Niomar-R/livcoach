import { Module } from '@nestjs/common';
import { AuditService } from './public/audit.service.js';

@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
