import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'crypto';
import { canonicalJson, type BaselineKind } from '@tscrm/assurance-contracts';
import { calculateBaseline, compareWithBaseline, type BaselineStatistics, type Sample } from '@tscrm/assurance-core';
import { Prisma, PrismaService, type Principal } from '@tscrm/service-kit';
import { AssetDataService, RUN_STATUS_MAX_AGE_SECONDS } from '../evaluation/asset-data.service';

/** Software limit (not engineering): the samples endpoint returns at most 200 000 readings per call. */
const MAX_PERIOD_DAYS = 31;
const SAMPLE_LIMIT = 200_000;

export interface CalculateBaselineInput {
  parameterKey: string;
  kind: BaselineKind;
  operatingMode?: string | null;
  from: string;
  to: string;
  runningOnly?: boolean;
  rationale: string;
  assuranceRecordId?: string | null;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * Baselines: calculated from the asset's own telemetry over a period an engineer chooses, stored for
 * review, approved by a different engineer, and only then used by rules (ADR-051). Nothing here
 * judges whether a period is representative: the calculation records everything that went into it
 * (period, filter, sample counts, exclusions), and the approval is the engineering judgement.
 */
@Injectable()
export class BaselinesService {
  constructor(private readonly prisma: PrismaService, private readonly data: AssetDataService) {}

  private async calculate(companyId: string, assetId: string, parameterKey: string, from: Date, to: Date, runningOnly: boolean) {
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new BadRequestException('from and to must be ISO date-times');
    if (to <= from) throw new BadRequestException('to must be after from');
    if (to.getTime() > Date.now() + 60_000) throw new BadRequestException('the period cannot end in the future');
    const days = (to.getTime() - from.getTime()) / 86_400_000;
    if (days > MAX_PERIOD_DAYS) throw new BadRequestException(`the period is ${days.toFixed(1)} days; at most ${MAX_PERIOD_DAYS} per calculation`);
    const { parameters } = await this.data.parameters(companyId, assetId);
    const prm = parameters.find((x) => x.parameterKey === parameterKey);
    if (!prm) throw new NotFoundException(`Parameter ${parameterKey} is not on this asset`);
    const { runKey } = this.data.stateKeys(parameters);
    if (runningOnly && !runKey) throw new UnprocessableEntityException('runningOnly needs a run-status parameter on the asset; calculate without it or map run status first');
    const span = Math.ceil((to.getTime() - from.getTime()) / 1000);
    const needs = new Map<string, number>([[parameterKey, span]]);
    if (runningOnly && runKey) needs.set(runKey, span + RUN_STATUS_MAX_AGE_SECONDS);
    const samples: Record<string, Sample[]> = await this.data.samples(companyId, assetId, needs, to, parameters);
    const total = Object.values(samples).reduce((n, v) => n + v.length, 0);
    if (total >= SAMPLE_LIMIT) throw new UnprocessableEntityException(`the period holds ${SAMPLE_LIMIT} or more readings; shorten it so no reading is left out`);
    const result = calculateBaseline(samples[parameterKey] ?? [], {
      from: from.toISOString(), to: to.toISOString(), runningOnly, runStatus: runKey ? samples[runKey] ?? [] : null, runStatusMaxAgeSeconds: RUN_STATUS_MAX_AGE_SECONDS,
    });
    return { result, unit: prm.unit ?? null };
  }

  async create(p: Principal, assetId: string, input: CalculateBaselineInput) {
    const runningOnly = input.runningOnly ?? true;
    if (input.kind === 'POST_MAINTENANCE' && !input.assuranceRecordId) throw new BadRequestException('A POST_MAINTENANCE baseline names the assurance record it follows');
    const from = new Date(input.from);
    const to = new Date(input.to);
    const { result, unit } = await this.calculate(p.companyId, assetId, input.parameterKey, from, to, runningOnly);
    if (!result.ok) throw new UnprocessableEntityException({ message: `Baseline not calculated: ${result.reason} - ${result.detail}`, dataQuality: result.quality });
    const operatingMode = input.operatingMode?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`baseline:${assetId}:${input.parameterKey}:${operatingMode ?? ''}`}))`;
      const last = await tx.equipmentBaseline.findFirst({ where: { companyId: p.companyId, assetId, parameterKey: input.parameterKey, operatingMode }, orderBy: { version: 'desc' }, select: { version: true } });
      const version = (last?.version ?? 0) + 1;
      const content = {
        assetId, parameterKey: input.parameterKey, operatingMode, kind: input.kind, version,
        periodFrom: from.toISOString(), periodTo: to.toISOString(), runningOnly, unit,
        statistics: result.statistics, dataQuality: result.quality, rationale: input.rationale, assuranceRecordId: input.assuranceRecordId ?? null,
      };
      return tx.equipmentBaseline.create({
        data: {
          companyId: p.companyId, assetId, parameterKey: input.parameterKey, operatingMode, kind: input.kind, version, status: 'IN_REVIEW',
          periodFrom: from, periodTo: to, runningOnly, unit,
          statistics: result.statistics as unknown as Prisma.InputJsonValue,
          dataQuality: result.quality as unknown as Prisma.InputJsonValue,
          rationale: input.rationale, assuranceRecordId: input.assuranceRecordId ?? null, calculatedBy: p.id,
          contentSha256: sha256(canonicalJson(content as unknown as Record<string, unknown>)),
        },
      });
    });
  }

  list(companyId: string, assetId: string, parameterKey?: string) {
    return this.prisma.equipmentBaseline.findMany({
      where: { companyId, assetId, ...(parameterKey ? { parameterKey } : {}) },
      orderBy: [{ parameterKey: 'asc' }, { operatingMode: 'asc' }, { version: 'desc' }],
      take: 200,
    });
  }

  async get(companyId: string, id: string) {
    const b = await this.prisma.equipmentBaseline.findFirst({ where: { id, companyId } });
    if (!b) throw new NotFoundException('Baseline not found');
    const approval = b.approvalId ? await this.prisma.approval.findFirst({ where: { id: b.approvalId, companyId } }) : null;
    return { ...b, approval };
  }

  /** Approve or reject a baseline in review. A different engineer than the one who calculated it decides. */
  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    return this.prisma.$transaction(async (tx) => {
      const b = await tx.equipmentBaseline.findFirst({ where: { id, companyId: p.companyId } });
      if (!b) throw new NotFoundException('Baseline not found');
      if (b.status !== 'IN_REVIEW') throw new ConflictException(`Baseline is ${b.status}`);
      if (b.calculatedBy === p.id) throw new ConflictException('A baseline must be approved by a different engineer than the one who calculated it');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`baseline:${b.assetId}:${b.parameterKey}:${b.operatingMode ?? ''}`}))`;
      const now = new Date();
      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId, subjectType: 'BASELINE', subjectId: b.id, decision, decidedBy: p.id, decidedRole: 'HVAC_ENGINEER',
          comment: comment ?? null, sourceReferenceIds: [], authoredBy: b.calculatedBy, subjectSha256: b.contentSha256,
        },
      });
      if (decision === 'APPROVED') {
        await tx.equipmentBaseline.updateMany({
          where: { companyId: p.companyId, assetId: b.assetId, parameterKey: b.parameterKey, operatingMode: b.operatingMode, status: 'APPROVED' },
          data: { status: 'SUPERSEDED', supersededAt: now },
        });
      }
      return tx.equipmentBaseline.update({ where: { id }, data: { status: decision, approvalId: approval.id, decidedBy: p.id, decidedAt: now } });
    });
  }

  /** A recent period against the baseline, with the same filter. Descriptive: differences only, no judgement. */
  async compare(companyId: string, id: string, fromIso: string, toIso: string) {
    const b = await this.prisma.equipmentBaseline.findFirst({ where: { id, companyId } });
    if (!b) throw new NotFoundException('Baseline not found');
    const { result } = await this.calculate(companyId, b.assetId, b.parameterKey, new Date(fromIso), new Date(toIso), b.runningOnly);
    if (!result.ok) return { baselineId: b.id, from: fromIso, to: toIso, comparable: false, reason: `${result.reason}: ${result.detail}`, dataQuality: result.quality };
    const cmp = compareWithBaseline(b.statistics as unknown as Partial<BaselineStatistics>, result.statistics);
    return {
      baselineId: b.id, baselineStatus: b.status, baselineVersion: b.version, parameterKey: b.parameterKey, operatingMode: b.operatingMode, unit: b.unit,
      from: fromIso, to: toIso, comparable: true, current: result.statistics, dataQuality: result.quality, ...cmp,
      note: b.operatingMode
        ? `The baseline is for mode ${b.operatingMode}; the comparison period uses the same running filter but is not restricted to that mode.`
        : 'Same running filter as the baseline.',
    };
  }
}
