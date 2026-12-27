import { Injectable } from '@nestjs/common';
import { chainAuditEntry } from '@tscrm/assurance-core';
import { Prisma, type Principal } from '@tscrm/service-kit';

/**
 * Tenant-wide, append-only, hash-chained configuration audit (configuration_changes).
 * Call inside the transaction that makes the change.
 */
@Injectable()
export class AuditService {
  async record(
    tx: Prisma.TransactionClient,
    p: Principal,
    change: { entityType: string; entityId: string; action: string; before?: unknown; after?: unknown; reason?: string },
  ): Promise<void> {
    // Serialise appends per tenant so seq and prev_hash stay a single chain.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`configuration_changes:${p.companyId}`}))`;
    const last = await tx.configurationChange.findFirst({ where: { companyId: p.companyId }, orderBy: { seq: 'desc' } });
    const seq = (last?.seq ?? 0n) + 1n;
    const occurredAt = new Date();
    const entry = {
      companyId: p.companyId,
      seq: seq.toString(),
      entityType: change.entityType,
      entityId: change.entityId,
      action: change.action,
      before: change.before ?? null,
      after: change.after ?? null,
      actorId: p.id,
      actorRoles: p.roles,
      reason: change.reason ?? null,
      occurredAt: occurredAt.toISOString(),
    };
    const prevHash = last?.entryHash ?? null;
    await tx.configurationChange.create({
      data: {
        companyId: p.companyId,
        seq,
        entityType: change.entityType,
        entityId: change.entityId,
        action: change.action,
        before: (change.before ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        after: (change.after ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        actorId: p.id,
        actorRoles: p.roles,
        reason: change.reason ?? null,
        occurredAt,
        prevHash,
        entryHash: chainAuditEntry(prevHash, entry),
      },
    });
  }
}
