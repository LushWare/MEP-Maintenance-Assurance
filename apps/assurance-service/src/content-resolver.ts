import { Injectable, NotFoundException } from '@nestjs/common';
import type { MaintenanceProcedure, MaintenanceRequirement } from '@tscrm/assurance-contracts';
import { PrismaService } from '@tscrm/service-kit';

/**
 * Which version of a procedure / requirement a tenant uses: its own APPROVED version if any,
 * otherwise the newest version (for procedures: the tenant's version under review, then
 * platform; for requirements: tenant copy first, then platform). Callers decide what an
 * unapproved version may be used for (readiness reports it as a blocking gap).
 */
@Injectable()
export class ContentResolver {
  constructor(private readonly prisma: PrismaService) {}

  async procedure(companyId: string, procedureKey: string) {
    const rows = await this.prisma.maintenanceProcedure.findMany({
      where: { procedureKey, OR: [{ companyId }, { companyId: null }] },
      include: { versions: { orderBy: { createdAt: 'desc' } } },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
    });
    // A tenant's DRAFT or REJECTED version is work in progress in the builder and is never used
    // for work, even in simulation; a version under review passed the builder's checks.
    const tenant = rows.filter((r) => r.companyId !== null).flatMap((r) => r.versions);
    const platform = rows.filter((r) => r.companyId === null).flatMap((r) => r.versions);
    const v =
      rows.flatMap((r) => r.versions).find((x) => x.status === 'APPROVED') ??
      tenant.find((x) => x.status === 'IN_REVIEW') ??
      platform.find((x) => x.status !== 'RETIRED' && x.status !== 'REJECTED');
    if (!v) throw new NotFoundException(`Procedure ${procedureKey} not found`);
    const document = v.document as unknown as MaintenanceProcedure;
    // The row status is the authority over the status written inside the document.
    return { id: v.id, version: v.version, status: v.status, document: { ...document, status: v.status } as MaintenanceProcedure, documentSha256: v.documentSha256 };
  }

  async requirement(companyId: string, requirementKey: string) {
    const rows = await this.prisma.maintenanceRequirement.findMany({
      where: { requirementKey, OR: [{ companyId }, { companyId: null }] },
      include: { versions: { orderBy: { createdAt: 'desc' } } },
      orderBy: { companyId: { sort: 'asc', nulls: 'last' } },
    });
    const v = rows.flatMap((r) => r.versions).find((x) => x.status === 'APPROVED') ?? rows[0]?.versions.find((x) => x.status !== 'RETIRED' && x.status !== 'REJECTED');
    if (!v) throw new NotFoundException(`Requirement ${requirementKey} not found`);
    return { id: v.id, version: v.version, status: v.status, document: v.document as unknown as MaintenanceRequirement };
  }
}
