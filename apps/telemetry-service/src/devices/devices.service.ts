import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assessCommissioning, commissioningSnapshot, commissioningStatus, type CommissioningInput, type CommissioningStatus, type StatedAccuracy } from '@tscrm/assurance-core';
import { Prisma } from '@tscrm/assurance-db';
import { PrismaService, type Principal } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';
import type { CommissionDataPointDto, CreateCalibrationDto, CreateDeviceDto, DataPointDetailsDto, UpdateDeviceDto, VerifyCommissioningDto } from './devices.dto';

const VERIFIER_ROLES = ['HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR'] as const;
const json = (v: unknown) => v as Prisma.InputJsonValue;

export interface PointCommissioning {
  dataPointId: string;
  externalRef: string;
  parameterKey: string | null;
  status: CommissioningStatus;
  reason: string;
  recordId: string | null;
  performedAt: string | null;
  verifiedAt: string | null;
}

/**
 * Field devices, calibrations and sensor commissioning (Phase 6, ADR-094/095). telemetry-service
 * owns all of these. Commissioning compares what people stated (datasheet accuracy, instrument
 * uncertainty, calibration due dates) with what the point actually sends; it supplies no value.
 */
@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService, private readonly assets: AssetDirectory) {}

  // ---------------------------------------------------------------- devices

  async listDevices(p: Principal, gatewayId?: string) {
    return this.prisma.device.findMany({
      where: { companyId: p.companyId, ...(gatewayId ? { gatewayId } : {}) },
      orderBy: [{ gatewayId: 'asc' }, { createdAt: 'asc' }],
      include: { dataPoints: { select: { id: true, externalRef: true, unit: true } }, calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1 } },
    });
  }

  async createDevice(p: Principal, dto: CreateDeviceDto) {
    if (dto.gatewayId) await this.gatewayOf(p, dto.gatewayId);
    return this.prisma.device.create({
      data: {
        companyId: p.companyId, gatewayId: dto.gatewayId ?? null, kind: dto.kind, protocol: dto.protocol, address: dto.address ?? null,
        manufacturer: dto.manufacturer ?? null, model: dto.model ?? null, serialNumber: dto.serialNumber ?? null,
        accuracy: dto.accuracy ? json(dto.accuracy) : Prisma.DbNull, datasheetRef: dto.datasheetRef ?? null,
      },
    });
  }

  async updateDevice(p: Principal, id: string, dto: UpdateDeviceDto) {
    const dev = await this.prisma.device.findFirst({ where: { id, companyId: p.companyId } });
    if (!dev) throw new NotFoundException('Device not found');
    if (dto.gatewayId) await this.gatewayOf(p, dto.gatewayId);
    if (dto.status === 'COMMISSIONED') throw new BadRequestException('A device becomes COMMISSIONED only through a verified commissioning of its data points');
    const installed = dto.status === 'INSTALLED' || dto.installedAt !== undefined;
    return this.prisma.device.update({
      where: { id },
      data: {
        ...(dto.gatewayId !== undefined ? { gatewayId: dto.gatewayId } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.manufacturer !== undefined ? { manufacturer: dto.manufacturer } : {}),
        ...(dto.model !== undefined ? { model: dto.model } : {}),
        ...(dto.serialNumber !== undefined ? { serialNumber: dto.serialNumber } : {}),
        ...(dto.accuracy !== undefined ? { accuracy: json(dto.accuracy) } : {}),
        ...(dto.datasheetRef !== undefined ? { datasheetRef: dto.datasheetRef } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.installationNotes !== undefined ? { installationNotes: dto.installationNotes } : {}),
        ...(installed ? { installedAt: dto.installedAt ? new Date(dto.installedAt) : dev.installedAt ?? new Date(), installedBy: dev.installedBy ?? p.id } : {}),
      },
    });
  }

  /** Installation facts of a data point. Range changes are allowed (they change the commissioning snapshot). */
  async dataPointDetails(p: Principal, id: string, dto: DataPointDetailsDto) {
    const dp = await this.prisma.dataPoint.findFirst({ where: { id, companyId: p.companyId } });
    if (!dp) throw new NotFoundException('Data point not found');
    if (dto.deviceId) {
      const dev = await this.prisma.device.findFirst({ where: { id: dto.deviceId, companyId: p.companyId } });
      if (!dev) throw new BadRequestException('Device not found in this tenant');
      if (dev.gatewayId && dp.gatewayId && dev.gatewayId !== dp.gatewayId) throw new BadRequestException('Device and data point are on different gateways');
    }
    const lo = dto.measurementRangeMin ?? dp.measurementRangeMin;
    const hi = dto.measurementRangeMax ?? dp.measurementRangeMax;
    if (lo !== null && hi !== null && lo >= hi) throw new BadRequestException('measurementRangeMin must be below measurementRangeMax');
    return this.prisma.dataPoint.update({
      where: { id },
      data: {
        ...(dto.deviceId !== undefined ? { deviceId: dto.deviceId } : {}),
        ...(dto.installationLocation !== undefined ? { installationLocation: dto.installationLocation } : {}),
        ...(dto.measurementType !== undefined ? { measurementType: dto.measurementType } : {}),
        ...(dto.measurementRangeMin !== undefined ? { measurementRangeMin: dto.measurementRangeMin } : {}),
        ...(dto.measurementRangeMax !== undefined ? { measurementRangeMax: dto.measurementRangeMax } : {}),
      },
    });
  }

  // ---------------------------------------------------------------- calibrations (append-only table)

  async createCalibration(p: Principal, dto: CreateCalibrationDto) {
    const dp = await this.prisma.dataPoint.findFirst({ where: { id: dto.dataPointId, companyId: p.companyId } });
    if (!dp) throw new NotFoundException('Data point not found');
    const at = new Date(dto.calibratedAt);
    const due = new Date(dto.dueAt);
    if (at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('calibratedAt is in the future');
    if (due <= at) throw new BadRequestException('dueAt must be after calibratedAt');
    return this.prisma.sensorCalibration.create({
      data: {
        companyId: p.companyId, dataPointId: dp.id, deviceId: dp.deviceId, calibratedAt: at, dueAt: due, method: dto.method, result: dto.result,
        asFound: dto.asFound ? json(dto.asFound) : Prisma.DbNull, asLeft: dto.asLeft ? json(dto.asLeft) : Prisma.DbNull,
        certificateEvidenceId: dto.certificateEvidenceId ?? null, performedBy: p.id,
      },
    });
  }

  async calibrations(p: Principal, dataPointId: string) {
    return this.prisma.sensorCalibration.findMany({ where: { companyId: p.companyId, dataPointId }, orderBy: { calibratedAt: 'desc' } });
  }

  // ---------------------------------------------------------------- commissioning

  /** The facts commissioning reads, as they are now. */
  private async facts(companyId: string, dataPointId: string, at: Date) {
    const dp = await this.prisma.dataPoint.findFirst({
      where: { id: dataPointId, companyId },
      include: {
        device: true, gateway: true,
        mappings: { where: { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] }, orderBy: { validFrom: 'desc' }, take: 1 },
        calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1 },
      },
    });
    if (!dp) throw new NotFoundException('Data point not found');
    const m = dp.mappings[0] ?? null;
    let mapping: CommissioningInput['mapping'] = null;
    if (m) {
      const dir = await this.assets.parameters(companyId, m.assetId);
      const prm = dir.parameters.find((x) => x.id === m.parameterId);
      mapping = { id: m.id, assetId: m.assetId, parameterKey: prm?.parameterKey ?? m.parameterId, parameterUnit: prm?.unit ?? '', componentId: prm?.componentId ?? null };
    }
    const cal = dp.calibrations[0] ?? null;
    const base: Pick<CommissioningInput, 'dataPoint' | 'device' | 'gateway' | 'mapping' | 'calibration'> = {
      dataPoint: {
        id: dp.id, externalRef: dp.externalRef, source: dp.source, valueType: dp.valueType, unit: dp.unit, measurementType: dp.measurementType,
        measurementRangeMin: dp.measurementRangeMin, measurementRangeMax: dp.measurementRangeMax, staleAfterSeconds: dp.staleAfterSeconds,
        status: dp.status, installationLocation: dp.installationLocation,
      },
      device: dp.device ? {
        id: dp.device.id, manufacturer: dp.device.manufacturer, model: dp.device.model, serialNumber: dp.device.serialNumber,
        protocol: dp.device.protocol, address: dp.device.address, accuracy: (dp.device.accuracy as StatedAccuracy | null) ?? null,
      } : null,
      gateway: dp.gateway ? { id: dp.gateway.id, serialNumber: dp.gateway.serialNumber, status: dp.gateway.status, lastSeenAt: dp.gateway.lastSeenAt?.toISOString() ?? null } : null,
      mapping,
      calibration: cal ? { id: cal.id, calibratedAt: cal.calibratedAt.toISOString(), dueAt: cal.dueAt?.toISOString() ?? null, result: cal.result } : null,
    };
    return { dp, base };
  }

  async commission(p: Principal, dataPointId: string, dto: CommissionDataPointDto) {
    if (p.kind !== 'user') throw new ForbiddenException('Commissioning is performed by people');
    const at = new Date();
    const { dp, base } = await this.facts(p.companyId, dataPointId, at);
    const seconds = dto.windowSeconds ?? dp.staleAfterSeconds;
    const from = new Date(at.getTime() - seconds * 1000);
    const [counts, flags] = await Promise.all([
      this.prisma.$queryRaw<{ quality: string; n: number; mean: number | null }[]>`
        SELECT quality, count(*)::int AS n, avg(value_num)::float8 AS mean FROM telemetry
        WHERE company_id = ${p.companyId} AND data_point_id = ${dp.id} AND measured_at > ${from} AND measured_at <= ${at}
        GROUP BY quality`,
      this.prisma.$queryRaw<{ flag: string; n: number }[]>`
        SELECT f AS flag, count(*)::int AS n FROM telemetry, unnest(quality_flags) AS f
        WHERE company_id = ${p.companyId} AND data_point_id = ${dp.id} AND measured_at > ${from} AND measured_at <= ${at} AND quality = 'BAD'
        GROUP BY f`,
    ]);
    const n = (q: string) => counts.find((c) => c.quality === q)?.n ?? 0;
    const window = {
      from: from.toISOString(), to: at.toISOString(), good: n('GOOD'), uncertain: n('UNCERTAIN'), bad: n('BAD'),
      goodMean: counts.find((c) => c.quality === 'GOOD')?.mean ?? null, flags: Object.fromEntries(flags.map((f) => [f.flag, f.n])),
    };
    const input: CommissioningInput = {
      ...base, at: at.toISOString(), window,
      reference: dto.reference ? { value: dto.reference.value, unit: dto.reference.unit, measuredAt: new Date(dto.reference.measuredAt).toISOString(), instrument: { ...dto.reference.instrument, calibrationValidUntil: new Date(dto.reference.instrument.calibrationValidUntil).toISOString(), uncertaintyUnit: dto.reference.instrument.uncertaintyUnit ?? null } } : null,
      evidence: dto.evidence ?? [],
    };
    const a = assessCommissioning(input);
    const snap = commissioningSnapshot(base);
    return this.prisma.sensorCommissioningRecord.create({
      data: {
        companyId: p.companyId, dataPointId: dp.id, deviceId: base.device?.id ?? null, gatewayId: base.gateway?.id ?? null,
        mappingId: base.mapping?.id ?? null, assetId: base.mapping?.assetId ?? null, parameterKey: base.mapping?.parameterKey ?? null, componentId: base.mapping?.componentId ?? null,
        result: a.result, checks: json(a.checks), referenceCheck: input.reference ? json({ reference: input.reference, comparison: a.referenceComparison }) : Prisma.DbNull,
        window: json(window), snapshot: json(snap.snapshot), snapshotSha256: snap.sha256, evidence: json(input.evidence), notes: dto.notes ?? null,
        performedBy: p.id, performedRoles: p.roles, performedAt: at,
      },
    });
  }

  async verify(p: Principal, recordId: string, dto: VerifyCommissioningDto) {
    if (p.kind !== 'user') throw new ForbiddenException('Verification is done by people');
    const r = await this.prisma.sensorCommissioningRecord.findFirst({ where: { id: recordId, companyId: p.companyId } });
    if (!r) throw new NotFoundException('Commissioning record not found');
    if (r.verificationDecision) throw new ConflictException(`Already ${r.verificationDecision} by ${r.verifiedBy}`);
    if (r.performedBy === p.id) throw new ForbiddenException('The person who performed the commissioning cannot verify it (four eyes)');
    if (dto.decision === 'ACCEPTED' && r.result !== 'PASSED') throw new BadRequestException('A failed commissioning cannot be accepted; fix the failed checks and commission again');
    if (dto.decision === 'REJECTED' && (dto.comment ?? '').trim().length < 10) throw new BadRequestException('A rejection needs a comment of at least 10 characters');
    // Accept only what is still true: the configuration must not have changed since the check.
    const { base } = await this.facts(p.companyId, r.dataPointId, new Date());
    if (dto.decision === 'ACCEPTED' && commissioningSnapshot(base).sha256 !== r.snapshotSha256) {
      throw new ConflictException('The device, configuration, mapping or calibration changed after this commissioning; commission the point again');
    }
    const role = VERIFIER_ROLES.find((x) => p.roles.includes(x)) ?? p.roles[0] ?? null;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.sensorCommissioningRecord.update({
        where: { id: r.id },
        data: { verificationDecision: dto.decision, verifiedBy: p.id, verifiedRole: role, verifiedAt: new Date(), verificationComment: dto.comment ?? null },
      });
      if (dto.decision === 'ACCEPTED' && r.deviceId) await tx.device.update({ where: { id: r.deviceId }, data: { status: 'COMMISSIONED' } });
      return updated;
    });
  }

  async records(p: Principal, filter: { dataPointId?: string; assetId?: string }) {
    return this.prisma.sensorCommissioningRecord.findMany({
      where: { companyId: p.companyId, ...(filter.dataPointId ? { dataPointId: filter.dataPointId } : {}), ...(filter.assetId ? { assetId: filter.assetId } : {}) },
      orderBy: { performedAt: 'desc' },
      take: 200,
    });
  }

  async record(p: Principal, id: string) {
    const r = await this.prisma.sensorCommissioningRecord.findFirst({ where: { id, companyId: p.companyId } });
    if (!r) throw new NotFoundException('Commissioning record not found');
    return r;
  }

  /** Commissioning status of each data point now (newest record against the configuration now). */
  async statusOf(companyId: string, dataPointIds: string[]): Promise<Map<string, PointCommissioning>> {
    const out = new Map<string, PointCommissioning>();
    const now = new Date();
    for (const id of [...new Set(dataPointIds)]) {
      const { dp, base } = await this.facts(companyId, id, now);
      const latest = await this.prisma.sensorCommissioningRecord.findFirst({ where: { companyId, dataPointId: id }, orderBy: { performedAt: 'desc' } });
      const s = commissioningStatus(
        latest ? { result: latest.result as 'PASSED' | 'FAILED', snapshotSha256: latest.snapshotSha256, verificationDecision: (latest.verificationDecision as 'ACCEPTED' | 'REJECTED' | null) ?? null } : null,
        commissioningSnapshot(base).sha256,
      );
      out.set(id, { dataPointId: id, externalRef: dp.externalRef, parameterKey: base.mapping?.parameterKey ?? null, ...s, recordId: latest?.id ?? null, performedAt: latest?.performedAt.toISOString() ?? null, verifiedAt: latest?.verifiedAt?.toISOString() ?? null });
    }
    return out;
  }

  /** Every data point currently mapped to the asset, with its commissioning status. */
  async assetCommissioning(companyId: string, assetId: string) {
    const now = new Date();
    const mappings = await this.prisma.sensorMapping.findMany({ where: { companyId, assetId, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] }, select: { dataPointId: true } });
    const status = await this.statusOf(companyId, mappings.map((m) => m.dataPointId));
    const points = [...status.values()].sort((a, b) => (a.parameterKey ?? '').localeCompare(b.parameterKey ?? ''));
    const count = (s: CommissioningStatus) => points.filter((x) => x.status === s).length;
    return {
      assetId, at: now.toISOString(), points,
      summary: { points: points.length, commissioned: count('COMMISSIONED'), awaitingVerification: count('AWAITING_VERIFICATION'), failed: count('FAILED'), recommissioningRequired: count('RECOMMISSIONING_REQUIRED'), notCommissioned: count('NOT_COMMISSIONED') },
    };
  }

  private async gatewayOf(p: Principal, id: string) {
    const gw = await this.prisma.gateway.findFirst({ where: { id, companyId: p.companyId } });
    if (!gw) throw new BadRequestException('Gateway not found in this tenant');
    return gw;
  }
}
