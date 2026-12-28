import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface StoredFile {
  /** `sha256/<first two hex>/<sha256>`: stable, content-derived, safe to store. */
  storageKey: string;
  sha256: string;
  sizeBytes: number;
}

export class FileStoreError extends Error {
  constructor(message: string, readonly code: 'NOT_FOUND' | 'MISSING' | 'HASH_MISMATCH') {
    super(message);
  }
}

const KEY = /^sha256\/[0-9a-f]{2}\/[0-9a-f]{64}$/;

/**
 * Content-addressed file storage on the local file system. The storage key derives from the
 * SHA-256 of the content, so a stored file can always be checked against the hash recorded
 * with it, and the same bytes are stored once. Writes are atomic (temp file + rename).
 * Inspection evidence and engineering documents use separate directories. Replace with object
 * storage (Supabase Storage / S3) for deployment; the interface stays the same.
 */
export class FileStore {
  constructor(readonly dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }

  static sha256(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
  }

  async put(bytes: Buffer): Promise<StoredFile> {
    const sha256 = FileStore.sha256(bytes);
    const file = this.pathOf(sha256);
    if (!existsSync(file)) {
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, bytes);
      await rename(tmp, file);
    }
    return { storageKey: `sha256/${sha256.slice(0, 2)}/${sha256}`, sha256, sizeBytes: bytes.length };
  }

  /** Reads a stored file and checks it still matches its recorded hash. */
  async read(storageKey: string, sha256: string): Promise<Buffer> {
    if (!KEY.test(storageKey) || !storageKey.endsWith(sha256)) throw new FileStoreError('File not found', 'NOT_FOUND');
    const file = this.pathOf(sha256);
    if (!existsSync(file)) throw new FileStoreError('File content missing from storage', 'MISSING');
    const bytes = await readFile(file);
    if (FileStore.sha256(bytes) !== sha256) throw new FileStoreError('File content does not match its recorded hash', 'HASH_MISMATCH');
    return bytes;
  }

  private pathOf(sha256: string): string {
    return path.join(this.dir, 'sha256', sha256.slice(0, 2), sha256);
  }
}
