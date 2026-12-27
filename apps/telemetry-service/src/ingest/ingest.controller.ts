import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Public } from '@tscrm/service-kit';
import { IngestService } from './ingest.service';

@ApiTags('telemetry')
@Controller('v1/telemetry')
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  /**
   * Gateway uplink. Authenticated by the gateway credential, not a user token.
   * Body: hvactor.telemetry.batch/v1 (packages/assurance-contracts/schemas/telemetry-batch.schema.json).
   * A retried batch returns the original result with replay=true.
   */
  @Public()
  @Post('batches')
  @HttpCode(200)
  @ApiHeader({ name: 'authorization', description: 'Gateway <credential>' })
  @ApiBody({ schema: { type: 'object', description: 'hvactor.telemetry.batch/v1' } })
  receive(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.ingest.ingest(authorization, body);
  }
}
