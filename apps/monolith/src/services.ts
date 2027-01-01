import type { Type } from '@nestjs/common';
import type { BootstrapOptions, DomainServiceName } from '@tscrm/service-kit';
import { ROUTES } from '../../api-gateway/src/routes';
import { AppModule as AssetModule } from '../../asset-service/src/app.module';
import { SERVICE_OPTIONS as ASSET_OPTIONS } from '../../asset-service/src/service-options';
import { AppModule as AssuranceModule } from '../../assurance-service/src/app.module';
import { SERVICE_OPTIONS as ASSURANCE_OPTIONS } from '../../assurance-service/src/service-options';
import { AppModule as MonitoringModule } from '../../monitoring-service/src/app.module';
import { SERVICE_OPTIONS as MONITORING_OPTIONS } from '../../monitoring-service/src/service-options';
import { AppModule as TelemetryModule } from '../../telemetry-service/src/app.module';
import { SERVICE_OPTIONS as TELEMETRY_OPTIONS } from '../../telemetry-service/src/service-options';

export interface DomainService {
  name: DomainServiceName;
  module: Type<unknown>;
  options: BootstrapOptions;
  /** Public prefix, as the api-gateway routes it: /api/asset. */
  publicPrefix: string;
  /** Loopback-only prefix other services call it on (its ServiceConfig URL): /_internal/asset. */
  internalPrefix: string;
  /** The env variable other services read its URL from: ASSET_SERVICE_URL. */
  urlEnv: string;
}

const MODULES: Record<DomainServiceName, { module: Type<unknown>; options: BootstrapOptions }> = {
  'asset-service': { module: AssetModule, options: ASSET_OPTIONS },
  'telemetry-service': { module: TelemetryModule, options: TELEMETRY_OPTIONS },
  'monitoring-service': { module: MonitoringModule, options: MONITORING_OPTIONS },
  'assurance-service': { module: AssuranceModule, options: ASSURANCE_OPTIONS },
};

export const INTERNAL_ROOT = '/_internal';

/** The four domain services, in the gateway's route order (which is also a safe start order). */
export const DOMAIN_SERVICES: DomainService[] = Object.entries(ROUTES).map(([publicPrefix, name]) => ({
  name,
  ...MODULES[name],
  publicPrefix,
  internalPrefix: `${INTERNAL_ROOT}/${publicPrefix.split('/').pop()}`,
  urlEnv: `${name.replace(/-service$/, '').toUpperCase()}_SERVICE_URL`,
}));
