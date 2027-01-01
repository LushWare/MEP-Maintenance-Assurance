import type { NextFunction, Request, Response } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopback(address: string | undefined): boolean {
  return !!address && LOOPBACK.has(address);
}

/**
 * The internal mounts carry service-to-service calls inside the monolith, so they answer only
 * connections from this machine. Their internal endpoints still require a service token, as in
 * the microservices.
 */
export function loopbackOnly(req: Request, res: Response, next: NextFunction): void {
  if (!isLoopback(req.socket.remoteAddress)) {
    res.status(404).json({ statusCode: 404, message: 'Not found' });
    return;
  }
  next();
}
