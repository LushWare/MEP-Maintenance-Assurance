import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import type { CreateDefectDto, DefectTransitionDto, RecordValidationRunDto } from './pilot.dto';

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Defect status moves. VERIFIED needs a passed retest run (also a trigger); closed states are final. */
const DEFECT_MOVES: Record<string, string[]> = {
  OPEN: ['IN_PROGRESS', 'RESOLVED', 'WONT_FIX', 'DUPLICATE'],
  IN_PROGRESS: ['OPEN', 'RESOLVED', 'WONT_FIX', 'DUPLICATE'],
  RESOLVED: ['VERIFIED', 'OPEN'],
  VERIFIED: [],
  WONT_FIX: ['OPEN'],
  DUPLICATE: ['OPEN'],
};

/** Validation runs and the defect register (Phase 6, ADR-098). Both keep their history. */
@Injectable()
export class ValidationService {
  constructor(private readonly prisma: PrismaService) {}

  async recordRun(p: Principal, dto: RecordValidationRunDto) {
    if (dto.pilotId) {
      const pilot = await this.prisma.pilotDeployment.findFirst({ where: { id: dto.pilotId, companyId: p.companyId } });
      if (!pilot) throw new BadRequestException('Pilot not found');
      // A run against ACTUAL pilot data can say so; a simulated run never claims more than its pilot.
      if (dto.dataClassification === 'ACTUAL' && pilot.dataClassification === 'SIMULATED') throw new BadRequestException('A run on a simulated deployment cannot be classified ACTUAL');
    }
    const okChecks = dto.checks.filter((c) => c?.ok === true).length;
    const badChecks = dto.checks.filter((c) => c?.ok !== true).length;
    if (dto.checks.length && (okChecks !== dto.passed || badChecks !== dto.failed)) throw new BadRequestException(`passed/failed (${dto.passed}/${dto.failed}) do not match the checks (${okChecks}/${badChecks})`);
    const status = dto.error ? 'ERROR' : dto.failed === 0 && dto.passed > 0 ? 'PASSED' : 'FAILED';
    return this.prisma.validationRun.create({
      data: {
        companyId: p.companyId, pilotId: dto.pilotId ?? null, suite: dto.suite, scenarioKey: dto.scenarioKey, title: dto.title, dataClassification: dto.dataClassification,
        status, passed: dto.passed, failed: dto.failed, checks: json(dto.checks.map((c) => ({ name: String(c.name).slice(0, 500), ok: c.ok === true, ...(c.detail ? { detail: String(c.detail).slice(0, 1000) } : {}) }))),
        environment: dto.environment || dto.error ? json({ ...(dto.environment ?? {}), ...(dto.error ? { error: dto.error } : {}) }) : Prisma.DbNull,
        gitCommit: dto.gitCommit ?? null, startedAt: new Date(dto.startedAt), finishedAt: new Date(dto.finishedAt), recordedBy: p.id,
      },
    });
  }

  runs(p: Principal, filter: { scenarioKey?: string; pilotId?: string }) {
    return this.prisma.validationRun.findMany({
      where: { companyId: p.companyId, ...(filter.scenarioKey ? { scenarioKey: filter.scenarioKey } : {}), ...(filter.pilotId ? { pilotId: filter.pilotId } : {}) },
      orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, suite: true, scenarioKey: true, title: true, dataClassification: true, status: true, passed: true, failed: true, gitCommit: true, startedAt: true, finishedAt: true, pilotId: true, recordedBy: true },
    });
  }

  async run(p: Principal, id: string) {
    const r = await this.prisma.validationRun.findFirst({ where: { id, companyId: p.companyId } });
    if (!r) throw new NotFoundException('Validation run not found');
    return r;
  }

  /** Latest run per scenario: the current validation state. */
  async summary(p: Principal) {
    const rows = await this.prisma.validationRun.findMany({ where: { companyId: p.companyId }, orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, scenarioKey: true, title: true, status: true, passed: true, failed: true, dataClassification: true, createdAt: true } });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.scenarioKey)) latest.set(r.scenarioKey, r);
    const list = [...latest.values()].sort((a, b) => a.scenarioKey.localeCompare(b.scenarioKey, undefined, { numeric: true }));
    return { scenarios: list, passed: list.filter((r) => r.status === 'PASSED').length, failed: list.filter((r) => r.status !== 'PASSED').length, checks: list.reduce((n, r) => n + r.passed + r.failed, 0) };
  }

  // ---------------------------------------------------------------- defects

  async createDefect(p: Principal, dto: CreateDefectDto) {
    if (dto.foundInRunId) await this.run(p, dto.foundInRunId);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const last = await tx.defect.findFirst({ where: { companyId: p.companyId }, orderBy: { number: 'desc' }, select: { number: true } });
          const d = await tx.defect.create({
            data: {
              companyId: p.companyId, number: (last?.number ?? 0) + 1, title: dto.title, description: dto.description, severity: dto.severity, category: dto.category,
              affectedArea: dto.affectedArea ?? null, reproduction: dto.reproduction ?? null, foundInRunId: dto.foundInRunId ?? null, foundIn: dto.foundIn ?? null, reportedBy: p.id,
            },
          });
          await tx.defectEvent.create({ data: { companyId: p.companyId, defectId: d.id, toStatus: 'OPEN', actorId: p.id, comment: 'reported' } });
          return d;
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && attempt < 2) continue;
        throw e;
      }
    }
    throw new ConflictException('Could not number the defect; try again');
  }

  defects(p: Principal, filter: { status?: string; severity?: string }) {
    return this.prisma.defect.findMany({
      where: { companyId: p.companyId, ...(filter.status ? { status: filter.status } : {}), ...(filter.severity ? { severity: filter.severity } : {}) },
      orderBy: [{ number: 'desc' }], take: 500,
    });
  }

  async defect(p: Principal, id: string) {
    const d = await this.prisma.defect.findFirst({ where: { id, companyId: p.companyId }, include: { events: { orderBy: { occurredAt: 'asc' } } } });
    if (!d) throw new NotFoundException('Defect not found');
    return d;
  }

  async transition(p: Principal, id: string, dto: DefectTransitionDto) {
    const d = await this.defect(p, id);
    if (!DEFECT_MOVES[d.status]?.includes(dto.status)) throw new ConflictException(`A defect cannot move from ${d.status} to ${dto.status}`);
    const resolution = dto.resolution ?? d.resolution;
    if (['RESOLVED', 'WONT_FIX', 'DUPLICATE'].includes(dto.status) && (resolution ?? '').trim().length < 10) throw new BadRequestException(`${dto.status} needs a resolution of at least 10 characters`);
    if (dto.status === 'VERIFIED') {
      if (!dto.retestRunId) throw new BadRequestException('VERIFIED needs the retest validation run that passed');
      const run = await this.run(p, dto.retestRunId);
      if (run.status !== 'PASSED') throw new BadRequestException(`Retest run ${run.id} is ${run.status}, not PASSED`);
      if (run.createdAt < d.updatedAt && d.status === 'RESOLVED') throw new BadRequestException('The retest run must be recorded after the fix was marked RESOLVED');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.defect.update({
        where: { id },
        data: { status: dto.status, ...(dto.resolution ? { resolution: dto.resolution } : {}), ...(dto.retestRunId ? { retestRunId: dto.retestRunId } : {}), ...(dto.severity ? { severity: dto.severity } : {}) },
      });
      await tx.defectEvent.create({ data: { companyId: p.companyId, defectId: id, fromStatus: d.status, toStatus: dto.status, actorId: p.id, comment: dto.comment, retestRunId: dto.retestRunId ?? null } });
      return updated;
    });
  }
}
