import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(process.env.MUNDA_MEDIA_DIR ?? process.env.MUNDA_MEDIA_ROOT ?? 'data/media');
const metadata = new Map<
  string,
  { path: string; mimeType: string; sha256: string; byteSize: number }
>();
const connection = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL;
const pool = connection ? new pg.Pool({ connectionString: connection }) : null;

export async function saveMedia(buffer: Buffer, mimeType: string, farmId?: string) {
  await mkdir(root, { recursive: true });
  const id = randomUUID();
  const path = resolve(root, id);
  await writeFile(path, buffer);
  const item = {
    path,
    mimeType,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    byteSize: buffer.length,
  };
  metadata.set(id, item);
  if (pool)
    await pool.query(
      `INSERT INTO media_objects(id,farm_id,kind,storage_key,sha256,byte_size,mime_type,created_at,verified_at)
       SELECT $1,id,$2,$3,$4,$5,$6,now(),now()
       FROM farms
       WHERE ($7::uuid IS NULL OR id=$7::uuid)
       ORDER BY created_at
       LIMIT 1`,
      [
        id,
        mimeType.startsWith('audio/') ? 'audio' : 'photo',
        path,
        item.sha256,
        item.byteSize,
        mimeType,
        farmId ?? null,
      ],
    );
  return { id, uri: `/api/media/${id}`, mimeType, sha256: item.sha256, byteSize: item.byteSize };
}
export async function loadMedia(id: string) {
  let item = metadata.get(id);
  if (!item && pool) {
    const result = await pool.query<{
      storage_key: string;
      mime_type: string;
      sha256: string;
      byte_size: string;
    }>('SELECT storage_key,mime_type,sha256,byte_size FROM media_objects WHERE id=$1', [id]);
    const row = result.rows[0];
    if (row) {
      item = {
        path: row.storage_key,
        mimeType: row.mime_type,
        sha256: row.sha256,
        byteSize: Number(row.byte_size),
      };
      metadata.set(id, item);
    }
  }
  if (!item) return null;
  return { ...item, buffer: await readFile(item.path) };
}
