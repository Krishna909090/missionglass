import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

/** Keys carry 256 bits of randomness, so a plain SHA-256 is enough: there is nothing to guess. */
export function hashKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function newProjectKey(): { secret: string; hash: string; prefix: string } {
  const secret = `mgk_${randomBytes(32).toString('base64url')}`;
  return { secret, hash: hashKey(secret), prefix: secret.slice(0, 8) };
}

export function secretsMatch(given: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(hashKey(given)), Buffer.from(hashKey(expected)));
}

export function bearer(header: string | undefined): string | null {
  const match = /^Bearer ([\w-]{20,200})$/.exec(header ?? '');
  return match?.[1] ?? null;
}

/**
 * The project key of a request. OpenTelemetry takes headers from an environment variable in which a
 * space has to be written as "%20", so there is a header without a space as well.
 */
export function projectKey(headers: IncomingHttpHeaders): string | null {
  const own = headers['x-missionglass-key'];
  return bearer(headers.authorization) ?? bearer(typeof own === 'string' ? `Bearer ${own}` : '');
}
