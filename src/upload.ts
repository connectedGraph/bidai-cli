import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import COS from 'cos-nodejs-sdk-v5';
import type { BidaiClient } from './client.js';
import type { CosCredentialBundle, PreCreateResponseData, UploadOptions, UploadResult } from './types.js';

export const ALLOWED_PAN_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'jpg', 'jpeg', 'png', 'webp',
]);

export const ALLOWED_PRINT_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'webp',
]);

export const MAX_PAN_FILE_SIZE = 128 * 1024 * 1024;
export const MAX_PRINT_FILE_SIZE = 650 * 1024 * 1024;
const COS_SLICE_SIZE = 5 * 1024 * 1024;

export async function computeFileMd5(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export function readHexRange(filePath: string, start: number, endInclusive: number): string {
  const length = Math.max(0, endInclusive - start + 1);
  if (length === 0) return '';
  const buf = Buffer.alloc(length);
  const fd = fs.openSync(filePath, 'r');
  try {
    const bytesRead = fs.readSync(fd, buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('hex');
  } finally {
    fs.closeSync(fd);
  }
}

export function validateUploadFile(size: number, extension: string, forPrint: boolean): string | null {
  const allowed = forPrint ? ALLOWED_PRINT_EXTENSIONS : ALLOWED_PAN_EXTENSIONS;
  if (!allowed.has(extension)) {
    return `不支持上传 .${extension || '未知'} 类型文件（允许：${[...allowed].join(', ')}）`;
  }
  const limit = forPrint ? MAX_PRINT_FILE_SIZE : MAX_PAN_FILE_SIZE;
  if (forPrint ? size > limit : size >= limit) {
    return forPrint ? '打印文件大小不能超过 650MB' : '网盘文件大小必须小于 128MB';
  }
  return null;
}

/**
 * 完整上传流程（与 cloud-spa.js `uploadManager` 1:1 对齐）：
 * 1. 计算文件 MD5、大小、扩展名
 * 2. POST /api/async/cloud/file/pre-create/
 * 3a. 若 exist === true：读取 [check_bytes_start, check_bytes_end] hex，调用 /api/async/cloud/file/create/ 完成秒传
 * 3b. 若 exist === false：使用返回临时凭证通过腾讯云 COS SDK 分片直传（过期前自动 renew-upload），完成后调用 /api/async/cloud/file/complete-upload/
 */
export async function uploadFile(
  client: BidaiClient,
  localFilePath: string,
  options: UploadOptions = {},
): Promise<UploadResult> {
  const resolved = path.resolve(localFilePath);
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`不是普通文件：${resolved}`);
  }

  const name = options.name || path.basename(resolved);
  const ext = (path.extname(name).replace(/^\./, '') || '').trim().toLowerCase();
  const forPrint = Boolean(options.forPrint);

  if (!options.skipValidation) {
    const err = validateUploadFile(stat.size, ext, forPrint);
    if (err) throw new Error(err);
  }

  const md5 = await computeFileMd5(resolved);
  const parentId = options.parentId ?? (forPrint ? -2 : -1);
  const filePath = options.filePath ?? (forPrint ? ['打印文件'] : []);

  const preCreateBody: Parameters<BidaiClient['preCreateUpload']>[0] = {
    md5,
    size: stat.size,
    name,
    extension: ext,
    file_path: filePath,
    parent_id: parentId,
  };
  if (forPrint) {
    preCreateBody.for_print = true;
  }

  const plan: PreCreateResponseData = await client.preCreateUpload(preCreateBody);

  // 分支 A：秒传
  if (plan.exist) {
    if (
      typeof plan.check_bytes_start !== 'number'
      || typeof plan.check_bytes_end !== 'number'
      || !plan.req_id
    ) {
      throw new Error(`秒传预创建返回字段不完整：${JSON.stringify(plan)}`);
    }
    const checkBytes = readHexRange(resolved, plan.check_bytes_start, plan.check_bytes_end);
    const createResp = await client.createInstantFile({
      md5,
      extension: ext,
      file_type: 0,
      name,
      file_path: filePath,
      check_bytes: checkBytes,
      req_id: plan.req_id,
      parent_id: parentId,
      ...(forPrint ? { for_print: true } : {}),
    });
    return {
      mode: 'instant',
      name,
      size: stat.size,
      md5,
      extension: ext,
      response: createResp,
    };
  }

  // 分支 B：腾讯云 COS 分片直传
  if (!plan.bucket_name || !plan.region || !plan.allow_prefix || !plan.credential) {
    throw new Error(`COS 上传预创建返回字段不完整：${JSON.stringify(plan)}`);
  }

  const bucket = plan.bucket_name;
  const region = plan.region;
  const key = plan.allow_prefix;
  let currentCred: CosCredentialBundle = plan.credential;
  let renewing: Promise<void> | undefined;

  const ensureCredential = async (): Promise<CosCredentialBundle> => {
    const nowSec = Date.now() / 1000;
    if ((currentCred.expiredTime ?? 0) <= nowSec + 60) {
      if (!renewing) {
        renewing = (async () => {
          const renewed = await client.renewUpload(key);
          if (
            renewed.allow_prefix !== key
            || renewed.bucket_name !== bucket
            || renewed.region !== region
            || !renewed.credential
          ) {
            throw new Error('续期上传目标不一致或缺少凭证');
          }
          currentCred = renewed.credential;
        })().finally(() => {
          renewing = undefined;
        });
      }
      await renewing;
    }
    if ((currentCred.expiredTime ?? 0) <= Date.now() / 1000 + 30) {
      throw new Error('未取得有效上传凭证');
    }
    return currentCred;
  };

  const cos = new COS({
    getAuthorization(_opts, callback) {
      ensureCredential()
        .then((cred) => {
          callback({
            TmpSecretId: cred.credentials.tmpSecretId,
            TmpSecretKey: cred.credentials.tmpSecretKey,
            SecurityToken: cred.credentials.sessionToken,
            StartTime: cred.startTime ?? Math.floor(Date.now() / 1000),
            ExpiredTime: cred.expiredTime ?? Math.floor(Date.now() / 1000) + 1800,
            ScopeLimit: true,
          });
        })
        .catch((err) => {
          callback(err instanceof Error ? err.message : String(err));
        });
    },
  });

  await new Promise<void>((resolve, reject) => {
    cos.uploadFile(
      {
        Bucket: bucket,
        Region: region,
        Key: key,
        FilePath: resolved,
        SliceSize: COS_SLICE_SIZE,
        onProgress(progressData) {
          options.onProgress?.({
            loaded: progressData.loaded,
            total: progressData.total,
            percent: progressData.percent,
            speed: progressData.speed,
          });
        },
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
  });

  const completeResp = await client.completeUpload(key);
  return {
    mode: 'cos',
    name,
    size: stat.size,
    md5,
    extension: ext,
    uploadKey: key,
    response: completeResp,
  };
}
