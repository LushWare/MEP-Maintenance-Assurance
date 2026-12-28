import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { gatewayTopic, isValidTopicSegment, MQTT_QOS } from '@tscrm/assurance-contracts';
import type { Gateway } from '@tscrm/assurance-db';
import { PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';
import { AssetDirectory } from '../asset-directory';
import { BrokerAdminService, gatewayRoleName } from '../mqtt/broker-admin.service';
import { MqttIngestionService } from '../mqtt/mqtt-ingestion.service';
import type { CreateDataPointDto, CreateMappingDto, ProvisionGatewayDto } from './gateways.dto';

export const hashCredential = (credential: string): string => createHash('sha256').update(credential, 'utf8').digest('hex');

@Injectable()
export class GatewaysService {
  private readonly log = new Logger('Gateways');

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ServiceClient,
    private readonly assets: AssetDirectory,
    private readonly broker: BrokerAdminService,
    private readonly ingestion: MqttIngestionService,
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
    // MQTT failure does not undo the provisioning: the HTTPS credential works, and MQTT can be enabled later.
    let mqtt: Awaited<ReturnType<GatewaysService['applyMqtt']>> | { error: string } | undefined;
    if (dto.mqtt) {
      try {
        mqtt = await this.applyMqtt(p, gw, credential);
      } catch (e) {
        mqtt = { error: (e as Error).message };
      }
    }
    return {
      gateway: safe,
      credential,
      ...(mqtt ? { mqtt } : {}),
      notice: 'Store this credential on the gateway now; it cannot be shown again. Send it as "Authorization: Gateway <credential>" (HTTPS) or as the MQTT password.',
    };
  }

  /** New credential for both transports. With an active MQTT account the broker is updated first, so the two never disagree. */
  async rotateCredential(p: Principal, id: string) {
    const gw = await this.owned(p, id);
    const credential = randomBytes(32).toString('base64url');
    const account = await this.prisma.gatewayMqttAccount.findUnique({ where: { gatewayId: id } });
    if (account?.status === 'ACTIVE') {
      try {
        await this.broker.setGatewayPassword(gw.serialNumber, credential);
      } catch (e) {
        throw new ServiceUnavailableException(`Credential not rotated: the MQTT broker could not be updated (${(e as Error).message})`);
      }
    }
    await this.prisma.gateway.update({ where: { id }, data: { credentialHash: hashCredential(credential) } });
    return { gatewayId: id, credential };
  }

  /**
   * Enables (or re-enables) the MQTT uplink for a gateway. Issues a NEW credential, used for both
   * HTTPS and MQTT, because the broker needs the plaintext once and only its hash is stored here.
   */
  async enableMqtt(p: Principal, id: string) {
    const gw = await this.owned(p, id);
    if (gw.status === 'RETIRED') throw new BadRequestException('Gateway is retired');
    const credential = randomBytes(32).toString('base64url');
    const mqtt = await this.applyMqtt(p, gw, credential);
    return {
      gatewayId: id,
      credential,
      mqtt,
      notice: 'Store this credential on the gateway now; it cannot be shown again. The previous credential no longer works, for HTTPS or MQTT.',
    };
  }

  private async applyMqtt(p: Principal, gw: Gateway, credential: string) {
    if (!this.broker.enabled) throw new ServiceUnavailableException('MQTT provisioning is not configured on this deployment (MQTT_ADMIN_USERNAME)');
    if (!isValidTopicSegment(gw.companyId) || !isValidTopicSegment(gw.serialNumber)) {
      throw new BadRequestException('Company id or gateway serial cannot be used in an MQTT topic');
    }
    const topicRoot = gatewayTopic(gw.companyId, gw.serialNumber, 'telemetry').replace(/\/telemetry$/, '');
    const base = { companyId: gw.companyId, username: gw.serialNumber, clientId: gw.serialNumber, topicRoot, brokerRole: gatewayRoleName(gw.serialNumber) };
    try {
      await this.broker.upsertGateway(gw.companyId, gw.serialNumber, credential);
    } catch (e) {
      const lastError = (e as Error).message.slice(0, 1000);
      await this.prisma.gatewayMqttAccount.upsert({
        where: { gatewayId: gw.id },
        create: { gatewayId: gw.id, ...base, status: 'FAILED', lastError, createdBy: p.id },
        update: { status: 'FAILED', lastError },
      });
      throw new ServiceUnavailableException(`MQTT not enabled: ${lastError}`);
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.gateway.update({ where: { id: gw.id }, data: { credentialHash: hashCredential(credential) } });
      await tx.gatewayMqttAccount.upsert({
        where: { gatewayId: gw.id },
        create: { gatewayId: gw.id, ...base, status: 'ACTIVE', brokerSyncedAt: now, createdBy: p.id },
        update: { ...base, status: 'ACTIVE', lastError: null, brokerSyncedAt: now },
      });
    });
    this.log.log(`gateway ${gw.serialNumber}: MQTT enabled by ${p.id}`);
    return this.connectionInfo(gw.companyId, gw.serialNumber);
  }

  /** Disables MQTT for a gateway. Ingestion refuses its messages even if the broker could not be reached. */
  async disableMqtt(p: Principal, id: string) {
    const gw = await this.owned(p, id);
    const account = await this.prisma.gatewayMqttAccount.findUnique({ where: { gatewayId: id } });
    if (!account) throw new NotFoundException('MQTT is not enabled for this gateway');
    let brokerError: string | null = null;
    try {
      await this.broker.disableGateway(gw.serialNumber);
    } catch (e) {
      brokerError = (e as Error).message.slice(0, 1000);
    }
    const updated = await this.prisma.gatewayMqttAccount.update({
      where: { gatewayId: id },
      data: { status: 'DISABLED', lastError: brokerError ? `broker not updated: ${brokerError}` : null, ...(brokerError ? {} : { brokerSyncedAt: new Date() }) },
    });
    return { gatewayId: id, status: updated.status, brokerSynced: !brokerError, ...(brokerError ? { brokerError } : {}) };
  }

  connectionInfo(companyId: string, serial: string) {
    return {
      url: this.ingestion.publicUrl,
      protocol: 'MQTT 5 (3.1.1 accepted) over TLS 1.2+',
      username: serial,
      clientId: serial,
      qos: MQTT_QOS,
      topics: {
        telemetry: gatewayTopic(companyId, serial, 'telemetry'),
        status: gatewayTopic(companyId, serial, 'status'),
        ack: gatewayTopic(companyId, serial, 'ack'),
        config: gatewayTopic(companyId, serial, 'config'),
      },
      payloads: { telemetry: 'hvactor.telemetry.batch/v1', status: 'hvactor.gateway.status/v1 (retained; also the will)', ack: 'hvactor.telemetry.ack/v1' },
    };
  }

  async owned(p: Principal, id: string) {
    const gw = await this.prisma.gateway.findFirst({ where: { id, companyId: p.companyId } });
    if (!gw) throw new NotFoundException('Gateway not found');
    return gw;
  }

  async list(p: Principal) {
    const rows = await this.prisma.gateway.findMany({ where: { companyId: p.companyId }, orderBy: { serialNumber: 'asc' }, include: { _count: { select: { dataPoints: true } }, mqttAccount: true } });
    return rows.map(({ credentialHash: _h, ...r }) => r);
  }

  async detail(p: Principal, id: string) {
    await this.owned(p, id);
    const gw = await this.prisma.gateway.findUniqueOrThrow({
      where: { id },
      include: {
        dataPoints: { orderBy: { externalRef: 'asc' }, include: { mappings: { where: { validTo: null } } } },
        batches: { orderBy: { receivedAt: 'desc' }, take: 20 },
        mqttAccount: true,
        rejections: { orderBy: { receivedAt: 'desc' }, take: 20 },
      },
    });
    const { credentialHash: _h, ...safe } = gw;
    return { ...safe, mqtt: gw.mqttAccount?.status === 'ACTIVE' ? this.connectionInfo(gw.companyId, gw.serialNumber) : null };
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
