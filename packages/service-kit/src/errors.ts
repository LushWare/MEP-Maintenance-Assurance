import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@tscrm/assurance-db';

interface Res {
  status(code: number): Res;
  json(body: unknown): void;
}

/**
 * Maps database errors to HTTP. The assurance schema enforces its integrity rules in Postgres
 * (CHECKs, partial uniques, immutability triggers raising restrict_violation): those surface as
 * 409 with the database's message, so a client learns e.g. that an approved limit set is immutable.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Exceptions');

  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Res>();
    if (err instanceof HttpException) {
      const body = err.getResponse();
      res.status(err.getStatus()).json(typeof body === 'string' ? { statusCode: err.getStatus(), message: body } : body);
      return;
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return void res.status(409).json({ statusCode: 409, message: 'Already exists', target: err.meta?.target });
      if (err.code === 'P2025') return void res.status(404).json({ statusCode: 404, message: 'Not found' });
      if (err.code === 'P2003') return void res.status(409).json({ statusCode: 409, message: 'Referenced record does not exist' });
      if (err.code === 'P2010' || err.code === 'P2004') return void res.status(409).json({ statusCode: 409, message: dbMessage(err.message) });
    }
    const msg = (err as Error)?.message ?? String(err);
    if (/restrict_violation|violates check constraint|assurance: /.test(msg)) {
      res.status(409).json({ statusCode: 409, message: dbMessage(msg) });
      return;
    }
    this.log.error(msg, (err as Error)?.stack);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ statusCode: 500, message: 'Internal server error' });
  }
}

function dbMessage(raw: string): string {
  const m = raw.match(/assurance: [^\n"]+|violates check constraint "[^"]+"/);
  return m ? m[0] : 'Database constraint violated';
}
