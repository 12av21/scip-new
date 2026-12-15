import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import type { ScipStore } from '../db/store.js';
import type { User } from '../models/types.js';
import { UUID_UPLOAD_FILENAME_REGEX } from '../validation/schemas.js';

export const MAX_UPLOAD_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_UPLOAD_FILE_COUNT = 4;

export const ALLOWED_IMAGE_MIMES: Record<string, { ext: string; contentType: string }> = {
  'image/jpeg': { ext: '.jpg', contentType: 'image/jpeg' },
  'image/png': { ext: '.png', contentType: 'image/png' },
  'image/webp': { ext: '.webp', contentType: 'image/webp' },
};

export function hasValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export function inferImageMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export interface R2StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
}

export interface StoredMediaMetadata {
  ownerId: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/**
 * Computes AWS Signature Version 4 headers for Cloudflare R2 S3-compatible API calls.
 */
export function signR2Request(params: {
  method: 'PUT' | 'GET' | 'DELETE';
  url: URL;
  body: Buffer;
  contentType?: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  extraHeaders?: Record<string, string>;
  now?: Date;
}): Record<string, string> {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = params.region || 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(params.body);

  const rawHeaders: Record<string, string> = {
    host: params.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(params.contentType ? { 'content-type': params.contentType } : {}),
    ...(params.extraHeaders ?? {}),
  };

  const sortedKeys = Object.keys(rawHeaders)
    .map((k) => k.toLowerCase())
    .sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${rawHeaders[k].trim()}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    params.url.pathname,
    params.url.search ? params.url.search.slice(1) : '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const out: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
    ...(params.contentType ? { 'content-type': params.contentType } : {}),
    ...(params.extraHeaders ?? {}),
  };
  return out;
}

export class ScipMediaStorage {
  public readonly backend: 'local' | 'r2';
  public readonly uploadDir: string;
  private readonly r2Config: R2StorageConfig | null;
  private readonly owners = new Map<string, StoredMediaMetadata>();
  private readonly fetchFn: typeof fetch;

  constructor(params: {
    backend?: 'local' | 'r2';
    uploadDir: string;
    r2Config?: R2StorageConfig | null;
    fetchFn?: typeof fetch;
  }) {
    this.backend = params.backend === 'r2' ? 'r2' : 'local';
    this.uploadDir = path.resolve(params.uploadDir);
    this.r2Config = params.r2Config ?? null;
    this.fetchFn = params.fetchFn ?? fetch;

    if (this.backend === 'local') {
      fs.mkdirSync(this.uploadDir, { recursive: true });
    } else if (!this.r2Config) {
      throw new Error('Cloudflare R2 storage requires endpoint, bucket, accessKeyId, and secretAccessKey.');
    }
  }

  public isReady(): boolean {
    if (this.backend === 'r2') {
      return Boolean(
        this.r2Config?.endpoint &&
          this.r2Config?.bucket &&
          this.r2Config?.accessKeyId &&
          this.r2Config?.secretAccessKey
      );
    }
    try {
      fs.accessSync(this.uploadDir, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private resolveLocalPath(filename: string): string {
    if (!UUID_UPLOAD_FILENAME_REGEX.test(filename)) {
      throw new Error('Invalid upload filename.');
    }
    const target = path.resolve(this.uploadDir, filename);
    if (!target.startsWith(this.uploadDir + path.sep)) {
      throw new Error('Path traversal rejected.');
    }
    return target;
  }

  private resolveR2ObjectUrl(filename: string): URL {
    if (!UUID_UPLOAD_FILENAME_REGEX.test(filename)) {
      throw new Error('Invalid upload filename.');
    }
    const base = this.r2Config!.endpoint.replace(/\/+$/, '');
    return new URL(`${base}/${encodeURIComponent(this.r2Config!.bucket)}/uploads/${encodeURIComponent(filename)}`);
  }

  private resolveMetaPath(filename: string): string {
    if (!UUID_UPLOAD_FILENAME_REGEX.test(filename)) {
      throw new Error('Invalid upload filename.');
    }
    const metaDir = path.join(this.uploadDir, '.meta');
    const target = path.resolve(metaDir, `${filename}.meta.json`);
    if (!target.startsWith(metaDir + path.sep)) {
      throw new Error('Path traversal rejected.');
    }
    return target;
  }

  public async saveImage(params: {
    buffer: Buffer;
    mimeType: string;
    ownerId: string;
  }): Promise<{ filename: string; url: string }> {
    const allowed = ALLOWED_IMAGE_MIMES[params.mimeType];
    if (!allowed || !hasValidImageMagicBytes(params.buffer, params.mimeType)) {
      throw new Error('Unsupported or malformed image file. Allowed: JPG, PNG, WEBP.');
    }
    if (params.buffer.length === 0 || params.buffer.length > MAX_UPLOAD_FILE_BYTES) {
      throw new Error('Image exceeds maximum allowed size of 5 MB.');
    }

    const filename = `${crypto.randomUUID()}${allowed.ext}`;
    const meta: StoredMediaMetadata = {
      ownerId: params.ownerId,
      contentType: allowed.contentType,
      sizeBytes: params.buffer.length,
      uploadedAt: new Date().toISOString(),
    };

    if (this.backend === 'r2') {
      const url = this.resolveR2ObjectUrl(filename);
      const headers = signR2Request({
        method: 'PUT',
        url,
        body: params.buffer,
        contentType: allowed.contentType,
        accessKeyId: this.r2Config!.accessKeyId,
        secretAccessKey: this.r2Config!.secretAccessKey,
        region: this.r2Config!.region,
        extraHeaders: {
          'x-amz-meta-owner-id': params.ownerId,
        },
      });
      const res = await this.fetchFn(url, {
        method: 'PUT',
        headers,
        body: new Uint8Array(params.buffer),
      });
      if (!res.ok) {
        throw new Error(`R2 upload failed with HTTP ${res.status}`);
      }
      this.owners.set(filename, meta);
      return { filename, url: `/uploads/${filename}` };
    }

    const targetPath = this.resolveLocalPath(filename);
    const metaPath = this.resolveMetaPath(filename);
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(targetPath, params.buffer);
    fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
    this.owners.set(filename, meta);
    return { filename, url: `/uploads/${filename}` };
  }

  public getMetadata(filename: string): StoredMediaMetadata | null {
    const cached = this.owners.get(filename);
    if (cached) return cached;
    if (this.backend === 'local' && UUID_UPLOAD_FILENAME_REGEX.test(filename)) {
      try {
        const metaPath = this.resolveMetaPath(filename);
        if (fs.existsSync(metaPath)) {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredMediaMetadata;
          this.owners.set(filename, parsed);
          return parsed;
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  public async readImage(filename: string): Promise<{ buffer: Buffer; contentType: string; ownerId: string | null } | null> {
    if (!UUID_UPLOAD_FILENAME_REGEX.test(filename)) {
      return null;
    }
    const contentType = inferImageMimeFromFilename(filename);

    if (this.backend === 'r2') {
      const url = this.resolveR2ObjectUrl(filename);
      const headers = signR2Request({
        method: 'GET',
        url,
        body: Buffer.alloc(0),
        accessKeyId: this.r2Config!.accessKeyId,
        secretAccessKey: this.r2Config!.secretAccessKey,
        region: this.r2Config!.region,
      });
      const res = await this.fetchFn(url, { method: 'GET', headers });
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new Error(`R2 fetch failed with HTTP ${res.status}`);
      }
      const arr = await res.arrayBuffer();
      const ownerId = res.headers.get('x-amz-meta-owner-id') ?? this.owners.get(filename)?.ownerId ?? null;
      return {
        buffer: Buffer.from(arr),
        contentType: res.headers.get('content-type') || contentType,
        ownerId,
      };
    }

    const targetPath = this.resolveLocalPath(filename);
    if (!fs.existsSync(targetPath)) {
      return null;
    }
    const buffer = fs.readFileSync(targetPath);
    const meta = this.getMetadata(filename);
    return {
      buffer,
      contentType: meta?.contentType || contentType,
      ownerId: meta?.ownerId ?? null,
    };
  }
}

export async function canActorAccessMedia(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  actor: User;
  filename: string;
  uploaderId: string | null;
}): Promise<boolean> {
  const { db, ai, actor, filename, uploaderId } = params;
  if (actor.role === 'admin' || actor.role === 'authority' || actor.role === 'analyst') {
    return true;
  }

  const refPath = `/uploads/${filename}`;
  const [reports, inspections, incidents] = await Promise.all([
    db.listReports(),
    db.listInspections(),
    db.listIncidents(),
  ]);

  const linkedReports = reports.filter((r) => r.images.includes(refPath));
  if (linkedReports.length > 0) {
    const visible = await ai.scopeReportsForActor(actor, linkedReports);
    if (visible.length > 0) return true;
  }

  const linkedInspections = inspections.filter((ins) => ins.evidencePhotos.includes(refPath));
  if (linkedInspections.length > 0) {
    const visibleIncidents = new Set(ai.scopeIncidentsForActor(actor, incidents).map((i) => i.id));
    if (linkedInspections.some((ins) => visibleIncidents.has(ins.incidentId))) {
      return true;
    }
  }

  // Unattached draft image during submission/inspection wizard: strictly uploader only.
  if (linkedReports.length === 0 && linkedInspections.length === 0 && uploaderId && uploaderId === actor.id) {
    return true;
  }

  return false;
}

export function wrapMulterArrayUpload(upload: multer.Multer, fieldName: string, maxCount: number): RequestHandler {
  const middleware = upload.array(fieldName, maxCount);
  return (req: Request, res: Response, next: NextFunction): void => {
    middleware(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Uploaded file exceeds the 5 MB size limit.' });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          res.status(400).json({ error: `A maximum of ${maxCount} files may be uploaded at once.` });
          return;
        }
        res.status(400).json({ error: `Invalid upload payload (${err.code}).` });
        return;
      }
      res.status(400).json({ error: 'Malformed multipart upload request.' });
    });
  };
}
