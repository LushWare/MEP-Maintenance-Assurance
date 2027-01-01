import { isLoopback } from '../src/loopback';

// services.ts imports every service module, which needs env and a database at import time only
// when instantiated; the mapping itself is checked without booting anything.
jest.mock('../../asset-service/src/app.module', () => ({ AppModule: class {} }));
jest.mock('../../telemetry-service/src/app.module', () => ({ AppModule: class {} }));
jest.mock('../../monitoring-service/src/app.module', () => ({ AppModule: class {} }));
jest.mock('../../assurance-service/src/app.module', () => ({ AppModule: class {} }));

import { DOMAIN_SERVICES } from '../src/services';

describe('monolith routing', () => {
  it('mounts every domain service on its gateway prefix and a loopback prefix', () => {
    expect(DOMAIN_SERVICES.map((s) => [s.name, s.publicPrefix, s.internalPrefix, s.urlEnv])).toEqual([
      ['asset-service', '/api/asset', '/_internal/asset', 'ASSET_SERVICE_URL'],
      ['telemetry-service', '/api/telemetry', '/_internal/telemetry', 'TELEMETRY_SERVICE_URL'],
      ['monitoring-service', '/api/monitoring', '/_internal/monitoring', 'MONITORING_SERVICE_URL'],
      ['assurance-service', '/api/assurance', '/_internal/assurance', 'ASSURANCE_SERVICE_URL'],
    ]);
  });

  it('uses each service\'s own boot options (body limits)', () => {
    const limits = Object.fromEntries(DOMAIN_SERVICES.map((s) => [s.name, s.options.bodyLimit]));
    expect(limits).toEqual({ 'asset-service': '28mb', 'telemetry-service': '5mb', 'monitoring-service': undefined, 'assurance-service': '15mb' });
  });

  it('accepts only loopback addresses on the internal mounts', () => {
    expect(['127.0.0.1', '::1', '::ffff:127.0.0.1'].every(isLoopback)).toBe(true);
    expect(['10.0.0.5', '::ffff:192.168.1.2', undefined].some(isLoopback)).toBe(false);
  });
});
