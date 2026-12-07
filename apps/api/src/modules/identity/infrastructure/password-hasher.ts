import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG } from '../../../infrastructure/tokens.js';

/**
 * Wachtwoordhashing met Argon2id (D-067). De parameters komen uit de configuratie; `needsRehash`
 * meldt of een bestaande hash met oudere parameters is gemaakt, zodat de aanroeper hem bij een
 * geslaagde login opnieuw berekent.
 */
@Injectable()
export class PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private options() {
    const { memoryKib, timeCost, parallelism } = this.config.argon2;
    // Standaardalgoritme van @node-rs/argon2 is Argon2id.
    return { memoryCost: memoryKib, timeCost, parallelism, outputLen: 32 };
  }

  hash(password: string): Promise<string> {
    return hash(password, this.options());
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  }

  /**
   * Verifieert tegen een dummyhash met dezelfde parameters, zodat een onbekend account dezelfde
   * rekentijd kost als een bekend account (geen tijdverschil tussen "bestaat niet" en "fout wachtwoord").
   */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash(randomBytes(24).toString('base64url'));
    await this.verify(await this.dummyHash, password);
    return false;
  }

  needsRehash(passwordHash: string): boolean {
    const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/u.exec(passwordHash);
    if (!match) return true;
    const { memoryKib, timeCost, parallelism } = this.config.argon2;
    return (
      Number(match[1]) !== memoryKib ||
      Number(match[2]) !== timeCost ||
      Number(match[3]) !== parallelism
    );
  }
}
