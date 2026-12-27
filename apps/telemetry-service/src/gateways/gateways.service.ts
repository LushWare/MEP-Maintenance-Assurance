import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';
import type { CreateDataPointDto, CreateMappingDto, ProvisionGatewayDto } from './gateways.dto';

export const hashCredential = (credential: string): string => createHash('sha256').update(credential, 'utf8').digest('hex');

@Injectable()
export class GatewaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly assets: AssetDirectory,
  ) {}

  /** Registers a gateway and returns its credential ONCE (only the hash is stored). */
  async provision(p: Principal, dto: ProvisionGatewayDto) {
    // Facilities belong to asset-service: ask it, with the caller's own token, whether this one is theirs.
    await this.client.call('asset-service', `/v1/facilities/${encodeURIComponent(dto.facilityId)}`, { principal: p });
    const credential = randomBytes(32).toString('base64url');
    const gw = await this.prisma.gateway.create({
      data: { companyId: p.companyId, facilityId: dto.facilityId, serialNumber: dto.serialNumber, name: dto.name, credentialHash: hashCredential(credential) },
    });
    const { credentialHash: _hidden, ...safe } = gw;
    return {
      gateway: safe,
      credential,
      notice: 'Store this credential on the gateway now; it cannot be shown again. Send it as "Authorization: Gateway <credential>".',
    };
  }

  async rotateCredential(p: Principal, id: string) {
    await this.owned(p, id);
    const credential = randomBytes(32).toString('base64url');
    await this.prisma.gateway.update({ where: { id }, data: { credentialHash: hashCredential(credential) } });
    return { gatewayId: id, credential };
  }

  async owned(p: Principal, id: string) {
    const gw = await this.prisma.gateway.findFirst({ where: { id, companyId: p.companyId } });
    if (!gw) throw new NotFoundException('Gateway not found');
    return gw;
  }

  async list(p: Principal) {
    const rows = await this.prisma.gateway.findMany({ where: { companyId: p.companyId }, orderBy: { serialNumber: 'asc' }, include: { _count: { select: { dataPoints: true } } } });
    return rows.map(({ credentialHash: _h, ...r }) => r);
  }

  async detail(p: Principal, id: string) {
    await this.owned(p, id);
    const gw = await this.prisma.gateway.findUniqueOrThrow({
      where: { id },
      include: { dataPoints: { orderBy: { externalRef: 'asc' }, include: { mappings: { where: { validTo: null } } } }, batches: { orderBy: { receivedAt: 'desc' }, take: 20 } },
    });
    const { credentialHash: _h, ...safe } = gw;
    return safe;
  }

  async createDataPoint(p: Principal, gatewayId: string, dto: CreateDataPointDto) {
    await this.owned(p, gatewayId);
    if (dto.measurementRangeMin !== undefined && dto.measurementRangeMax !== undefined && dto.measurementRangeMin >= dto.measurementRangeMax) {
      throw new BadRequestException('measurementRangeMin must be below measurementRangeMax');
    }
    return this.prisma.dataPoint.create({ data: { ...dto, companyId: p.companyId, gatewayId } });
  }

  /** Maps a data point to an asset parameter. History is kept: the previous open mapping is closed, never deleted. */
  async createMapping(p: Principal, dataPointId: string, dto: CreateMappingDto) {
    const dp = await this.prisma.dataPoint.findFirst({ where: { id: dataPointId, companyId: p.companyId }, include: { gateway: true } });
    if (!dp) throw new NotFoundException('Data point not found');
    const asset = await this.assets.parameters(p.companyId, dto.assetId);
    const prm = asset.parameters.find((x) => x.parameterKey === dto.parameterKey);
    if (!prm) throw new BadRequestException(`Asset has no parameter ${dto.parameterKey}`);
    if (dp.gateway && dp.gateway.facilityId !== asset.facilityId) throw new BadRequestException('Gateway and asset are in different facilities');
    if (prm.unit !== dp.unit) throw new BadRequestException(`Unit mismatch: data point ${dp.unit}, parameter ${prm.unit}. Configure the gateway to send ${prm.unit}.`);
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await tx.sensorMapping.updateMany({ where: { OR: [{ dataPointId }, { parameterId: prm.id }], validTo: null }, data: { validTo: now } });
      try {
        return await tx.sensorMapping.create({
          data: { companyId: p.companyId, dataPointId, assetId: dto.assetId, parameterId: prm.id, sensorSlotKey: dto.sensorSlotKey ?? null, validFrom: now, mappedBy: p.id },
        });
      } catch (e) {
        throw new ConflictException(`Mapping failed: ${(e as Error).message.split('\n').pop()}`);
      }
    });
  }

  async closeMapping(p: Principal, mappingId: string) {
    const m = await this.prisma.sensorMapping.findFirst({ where: { id: mappingId, companyId: p.companyId } });
    if (!m) throw new NotFoundException('Mapping not found');
    if (m.validTo) return m;
    return this.prisma.sensorMapping.update({ where: { id: mappingId }, data: { validTo: new Date() } });
  }
}
