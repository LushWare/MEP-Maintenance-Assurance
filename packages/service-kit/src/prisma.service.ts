import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@tscrm/assurance-db';

export { Prisma } from '@tscrm/assurance-db';

/**
 * One Prisma client per service process. All services share the `assurance` schema in this
 * phase, but each service may only touch the tables it owns (see TABLE_OWNERSHIP and the
 * ownership check run by `pnpm verify`).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Prisma');

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.log.log('connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
