import { Module } from '@nestjs/common';
import { ServiceKitModule } from '@tscrm/service-kit';
import { GatewayHealthController } from './gateway-health.controller';

@Module({
  imports: [ServiceKitModule.forRoot({ serviceName: 'api-gateway', database: false })],
  controllers: [GatewayHealthController],
})
export class AppModule {}
