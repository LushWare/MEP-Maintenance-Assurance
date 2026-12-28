import 'reflect-metadata';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EvidenceStore } from '../src/inspections/evidence.store';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest-of-image')]);

describe('EvidenceStore', () => {
  let dir: string;
  let store: EvidenceStore;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'evidence-'));
    process.env.EVIDENCE_DIR = dir;
    store = new EvidenceStore();
  });
  afterEach(() => {
    delete process.env.EVIDENCE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it('stores content under its SHA-256 and reads it back', async () => {
    const s = await store.put(PNG, 'image/png');
    expect(s.storageKey).toBe(`sha256/${s.sha256.slice(0, 2)}/${s.sha256}`);
    expect((await store.read(s.storageKey, s.sha256)).equals(PNG)).toBe(true);
  });

  it('rejects content that does not match the declared type', () => {
    expect(() => store.validate(Buffer.from('%PDF-1.7'), 'image/png')).toThrow(/not a valid image\/png/);
    expect(() => store.validate(PNG, 'image/gif')).toThrow(/Unsupported file type/);
    expect(() => store.validate(Buffer.alloc(0), 'image/png')).toThrow(/Empty/);
  });

  it('refuses to serve a file whose content no longer matches its hash', async () => {
    const s = await store.put(PNG, 'image/png');
    writeFileSync(path.join(dir, 'sha256', s.sha256.slice(0, 2), s.sha256), 'tampered');
    await expect(store.read(s.storageKey, s.sha256)).rejects.toThrow(/does not match/);
  });

  it('rejects storage keys outside the content-addressed layout', async () => {
    await expect(store.read('../../etc/passwd', 'a'.repeat(64))).rejects.toThrow(/not found/);
  });
});
