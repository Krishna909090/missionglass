import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Keys carry 256 bits of randomness, so a plain SHA-256 is enough: there is nothing to guess. */
export function hashKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function newProjectKey(): { secret: string; hash: string; prefix: string } {
  const secret = `ark_${randomBytes(32).toString('base64url')}`;
  return { secret, hash: hashKey(secret), prefix: secret.slice(0, 8) };
}

export function secretsMatch(given: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(hashKey(given)), Buffer.from(hashKey(expected)));
}

export function bearer(header: string | undefined): string | null {
  const match = /^Bearer ([\w-]{20,200})$/.exec(header ?? '');
  return match?.[1] ?? null;
}
