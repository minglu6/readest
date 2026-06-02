/**
 * MinIO / S3 storage wrapper.
 *
 * MVP uses presigned URLs (5-min TTL by default) for downloads — see PRD
 * Decisions. Upload still flows through the API route (Next.js
 * `req.formData()` → `putObject`) because the admin UI doesn't exist yet.
 */

import { Buffer } from 'node:buffer';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export type StorageConfig = {
  endpoint: string;
  publicEndpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle: boolean;
  presignTtlSeconds: number;
};

let cachedClient: { client: S3Client; presignClient: S3Client; config: StorageConfig } | undefined;

function readEnv(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v != null && v !== '') return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required env: ${name}`);
}

export function getStorageConfig(): StorageConfig {
  return {
    endpoint: readEnv('S3_ENDPOINT', 'http://localhost:9000'),
    publicEndpoint: readEnv(
      'S3_PUBLIC_ENDPOINT',
      process.env['S3_ENDPOINT'] ?? 'http://localhost:9000',
    ),
    region: readEnv('S3_REGION', 'us-east-1'),
    accessKeyId: readEnv('S3_ACCESS_KEY_ID'),
    secretAccessKey: readEnv('S3_SECRET_ACCESS_KEY'),
    bucket: readEnv('S3_BUCKET', 'readest-admin'),
    forcePathStyle: (process.env['S3_FORCE_PATH_STYLE'] ?? 'true') === 'true',
    presignTtlSeconds: Number(process.env['S3_PRESIGN_TTL'] ?? '300'),
  };
}

function getClients(): { client: S3Client; presignClient: S3Client; config: StorageConfig } {
  if (cachedClient) return cachedClient;
  const config = getStorageConfig();
  // The server-side client uses the internal endpoint (docker network /
  // localhost) for PUTs. The presign client uses the public endpoint so the
  // signed URL is reachable from a browser on the user's machine.
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  const presignClient = new S3Client({
    endpoint: config.publicEndpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  cachedClient = { client, presignClient, config };
  return cachedClient;
}

export async function putObject(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
): Promise<void> {
  const { client, config } = getClients();
  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

/**
 * Best-effort delete — used by the admin DELETE /api/admin/books/:id handler
 * to remove the underlying object after the DB row is gone. Swallows
 * "NotFound" so a partially-failed previous upload still lets the admin
 * clean up the catalog row. Other errors propagate.
 */
export async function deleteObject(key: string): Promise<void> {
  const { client, config } = getClients();
  try {
    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
  } catch (err) {
    if (
      typeof err === 'object' &&
      err != null &&
      (('name' in err && err.name === 'NotFound') ||
        ('$metadata' in err &&
          typeof (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode ===
            'number' &&
          (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode === 404))
    ) {
      return;
    }
    throw err;
  }
}

export async function objectExists(key: string): Promise<boolean> {
  const { client, config } = getClients();
  try {
    await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
    return true;
  } catch (err) {
    if (
      typeof err === 'object' &&
      err != null &&
      (('name' in err && err.name === 'NotFound') ||
        ('$metadata' in err &&
          typeof (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode ===
            'number' &&
          (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode === 404))
    ) {
      return false;
    }
    throw err;
  }
}

/**
 * Stream the bytes of an object straight from MinIO/S3 so callers can pipe
 * them to an HTTP response without buffering the whole file in memory.
 *
 * Used by `GET /api/admin/binary` (P6) — user-app server-side proxies
 * admin-uploaded binaries because the two MinIO instances have different
 * credentials / endpoints, so a presigned URL signed here is not reachable
 * from the user-app side.
 *
 * Returns `null` on `NoSuchKey` / 404 so the caller can map it to a 404
 * response without wrapping in try/catch. All other errors propagate.
 */
export async function getObjectStream(
  key: string,
): Promise<{ body: ReadableStream; contentLength: number | undefined } | null> {
  const { client, config } = getClients();
  try {
    const out = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    if (!out.Body) return null;
    const body = out.Body.transformToWebStream();
    return { body, contentLength: out.ContentLength };
  } catch (err) {
    if (
      typeof err === 'object' &&
      err != null &&
      (('name' in err && (err.name === 'NoSuchKey' || err.name === 'NotFound')) ||
        ('$metadata' in err &&
          typeof (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode ===
            'number' &&
          (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode === 404))
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * Read an entire object into memory as a Buffer. Used by the cover-backfill
 * route (A2) which re-reads an already-uploaded raw EPUB/CBZ to extract its
 * cover server-side. Returns `null` on 404 / NoSuchKey so the caller can map
 * it to a not-found response. All other errors propagate.
 *
 * Only call this for objects you know are bounded in size (book files).
 */
export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  const { client, config } = getClients();
  try {
    const out = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    if (!out.Body) return null;
    const bytes = await out.Body.transformToByteArray();
    return Buffer.from(bytes);
  } catch (err) {
    if (
      typeof err === 'object' &&
      err != null &&
      (('name' in err && (err.name === 'NoSuchKey' || err.name === 'NotFound')) ||
        ('$metadata' in err &&
          typeof (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode ===
            'number' &&
          (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode === 404))
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * Mint a short-lived presigned GET URL for the given key. Default TTL is
 * configurable via S3_PRESIGN_TTL (5 minutes by default).
 */
export async function presignGetUrl(
  key: string,
  options?: { ttlSeconds?: number; downloadFilename?: string },
): Promise<string> {
  const { presignClient, config } = getClients();
  const ttl = options?.ttlSeconds ?? config.presignTtlSeconds;
  const cmd = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ...(options?.downloadFilename
      ? {
          ResponseContentDisposition: `attachment; filename="${options.downloadFilename.replace(
            /"/g,
            '',
          )}"`,
        }
      : {}),
  });
  return getSignedUrl(presignClient, cmd, { expiresIn: ttl });
}

export const STORAGE_PREFIXES = {
  RAW: 'books/raw',
  EPUB: 'books/epub',
  COVERS: 'books/cover',
} as const;

/** Build the canonical object key for a raw uploaded file. */
export function rawObjectKey(hash: string, format: string): string {
  const ext = format.toLowerCase();
  return `${STORAGE_PREFIXES.RAW}/${hash}.${ext}`;
}

/**
 * Build the canonical object key for a book cover image. Mirrors
 * `rawObjectKey` so cover + raw keys stay parallel + content-addressed by the
 * book hash. `ext` is the lower-case image extension without the dot (jpg /
 * png / webp …).
 */
export function coverObjectKey(hash: string, ext: string): string {
  const cleanExt = ext.replace(/^\./, '').toLowerCase() || 'jpg';
  return `${STORAGE_PREFIXES.COVERS}/${hash}.${cleanExt}`;
}

/**
 * Mint a presigned GET URL for a book cover key, or `null` when the book has
 * no cover. Thin convenience wrapper over `presignGetUrl` so detail / list
 * pages don't have to null-check + import the presigner directly.
 */
export async function getBookCoverUrl(
  coverKey: string | null | undefined,
  options?: { ttlSeconds?: number },
): Promise<string | null> {
  if (!coverKey) return null;
  return presignGetUrl(coverKey, options);
}

/**
 * Test-only escape hatch — lets tests pin the cached clients to a fake
 * implementation. Not for production code paths.
 */
export function __setStorageClientsForTesting(
  override: { client: S3Client; presignClient: S3Client; config: StorageConfig } | undefined,
): void {
  cachedClient = override;
}
