import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/**
 * Argon2id hashing parameters. They follow the OWASP Password Storage Cheat
 * Sheet minimum: 19 MiB memory, 2 iterations, 1 lane. Hashes are salted by
 * argon2 per password. Plain passwords are never stored or logged.
 */
export const ARGON2_OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      // A malformed hash must never crash the login endpoint.
      return false;
    }
  }
}
