import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { buildSortedQuery, signRequest } from './signer.js';
import type {
  ApiBase,
  ApiResponse,
  BidaiClientOptions,
  HttpMethod,
  PanFileItem,
  PreCreateResponseData,
  QueryParams,
} from './types.js';

export const DEFAULT_SYNC_BASE = 'https://api.gaojiua.com/release';
export const DEFAULT_ASYNC_BASE = 'https://api.gaojiua.com/arelease';
export const APP_VERSION = '8000';

const PUBLIC_AUTH_PATHS = new Set([
  '/api/token/code/',
  '/api/token/',
  '/api/user/token/',
  '/api/user/token/code/',
]);

export class BidaiApiError extends Error {
  readonly status: number;
  readonly rawText: string;
  readonly data: unknown;
  readonly url: string;

  constructor(message: string, resp: ApiResponse) {
    super(message);
    this.name = 'BidaiApiError';
    this.status = resp.status;
    this.rawText = resp.rawText;
    this.data = resp.data;
    this.url = resp.url;
  }
}

export function resolveApiBase(apiPath: string, explicitBase?: ApiBase): ApiBase {
  if (explicitBase) return explicitBase;
  const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  return normalized.startsWith('/api/async/') ? 'async' : 'sync';
}

export function findScalarByKeys(node: unknown, keys: readonly string[]): string | number | undefined {
  if (node && typeof node === 'object') {
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findScalarByKeys(item, keys);
        if (hit !== undefined) return hit;
      }
      return undefined;
    }
    const rec = node as Record<string, unknown>;
    for (const k of keys) {
      const v = rec[k];
      if ((typeof v === 'string' && v.length > 0) || typeof v === 'number') {
        return v;
      }
    }
    for (const v of Object.values(rec)) {
      const hit = findScalarByKeys(v, keys);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

export class BidaiClient {
  private token?: string;
  readonly syncBaseUrl: string;
  readonly asyncBaseUrl: string;
  readonly timeoutMs: number;
  readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BidaiClientOptions = {}) {
    this.token = options.token;
    this.syncBaseUrl = (options.syncBaseUrl || process.env.BIDAI_BASE_SYNC || DEFAULT_SYNC_BASE).replace(/\/+$/, '');
    this.asyncBaseUrl = (options.asyncBaseUrl || process.env.BIDAI_BASE_ASYNC || DEFAULT_ASYNC_BASE).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.userAgent = options.userAgent ?? 'BidaiCLI/0.2 (+https://gaojiua.com/cloud/)';
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getToken(): string | undefined {
    return this.token;
  }

  setToken(token?: string): void {
    this.token = token;
  }

  /**
   * 底层通用请求：自动选择 release/arelease，自动附加签名头与业务头。
   */
  async request<T = unknown>(
    method: HttpMethod,
    apiPath: string,
    options: {
      params?: QueryParams;
      body?: unknown;
      base?: ApiBase;
      /** 若为 true，query 不拼进签名路径（对应 axios { params } 写法，如 upload-status） */
      paramsOutsideSign?: boolean;
      timeoutMs?: number;
    } = {},
  ): Promise<ApiResponse<T>> {
    const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    const baseKind = resolveApiBase(normalizedPath, options.base);
    const baseUrl = baseKind === 'async' ? this.asyncBaseUrl : this.syncBaseUrl;
    const queryStr = buildSortedQuery(options.params);

    const signUrlPath = options.paramsOutsideSign ? normalizedPath : `${normalizedPath}${queryStr}`;
    const fullUrl = `${baseUrl}${normalizedPath}${queryStr}`;

    const methodUpper = method.toUpperCase() as HttpMethod;
    const isPublicAuth = PUBLIC_AUTH_PATHS.has(normalizedPath);
    const hasBody = methodUpper !== 'GET' && options.body !== undefined;
    const signBody = methodUpper === 'POST' || methodUpper === 'DELETE'
      ? (options.body ?? {})
      : options.body;

    const sig = signRequest({
      method: methodUpper,
      urlPath: signUrlPath,
      body: signBody,
    });

    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      AppFingerprint: 'bidai',
      PlatformName: 'H5',
      SoftVersion: APP_VERSION,
      AppVersion: APP_VERSION,
      'User-Agent': this.userAgent,
      nonce: sig.nonce,
      sign: sig.sign,
      ts: sig.ts,
    };

    if (this.token && !isPublicAuth) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let requestBody: string | undefined;
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
      requestBody = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    } else if (methodUpper === 'POST' || methodUpper === 'DELETE') {
      headers['Content-Type'] = 'application/json';
      requestBody = JSON.stringify({});
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

    try {
      const res = await this.fetchImpl(fullUrl, {
        method: methodUpper,
        headers,
        body: requestBody,
        signal: controller.signal,
      });

      const rawText = await res.text();
      let data: unknown = rawText;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        // 保留原始文本
      }

      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });

      return {
        status: res.status,
        ok: res.ok,
        url: fullUrl,
        headers: respHeaders,
        rawText,
        data: data as T,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private assertOk<T>(resp: ApiResponse<T>, action: string): T {
    if (resp.status === 401) {
      throw new BidaiApiError(
        `${action}需要登录（401）。请先执行 \`bidai auth login\` 或 \`bidai auth token <token>\``,
        resp,
      );
    }
    if (!resp.ok) {
      const detail = findScalarByKeys(resp.data, ['detail', 'message', 'msg']);
      throw new BidaiApiError(
        `${action}失败 [${resp.status}]${detail ? `: ${detail}` : ''}`,
        resp,
      );
    }
    return resp.data;
  }

  // ---------------- 认证 ----------------

  async sendVerifyCode(phoneNumber: string): Promise<unknown> {
    const resp = await this.request('POST', '/api/user/token/code/', {
      body: { phone_number: phoneNumber },
    });
    return this.assertOk(resp, '发送验证码');
  }

  async loginWithCode(phoneNumber: string, code: string): Promise<{ token: string; raw: unknown }> {
    const resp = await this.request('POST', '/api/user/token/', {
      body: { phone_number: phoneNumber, password: code },
    });
    const payload = this.assertOk(resp, '登录');
    const token = findScalarByKeys(payload, ['access', 'token', 'access_token']);
    if (!token || typeof token !== 'string') {
      throw new BidaiApiError('登录返回中未找到 token 字段', resp);
    }
    this.token = token;
    return { token, raw: payload };
  }

  async getUserInfo(): Promise<unknown> {
    const resp = await this.request('GET', '/api/user/info/');
    return this.assertOk(resp, '获取用户信息');
  }

  // ---------------- 文件浏览与搜索 ----------------

  async listFiles(opts: { parentId?: number; page?: number; pageSize?: number } = {}): Promise<{
    items: PanFileItem[];
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: PanFileItem[] }>('GET', '/api/cloud/file/list/', {
      params: {
        parent_id: opts.parentId ?? -1,
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 50,
      },
    });
    const payload = this.assertOk(resp, '列目录');
    const items = Array.isArray(payload?.data) ? payload.data : [];
    return { items, raw: payload };
  }

  async searchFiles(opts: { keyword: string; page?: number; pageSize?: number }): Promise<{
    items: PanFileItem[];
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: PanFileItem[] }>('GET', '/api/cloud/file/search/', {
      params: {
        keyword: opts.keyword,
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 50,
      },
    });
    const payload = this.assertOk(resp, '搜索文件');
    const items = Array.isArray(payload?.data) ? payload.data : [];
    return { items, raw: payload };
  }

  async listRecentFiles(opts: { page?: number; pageSize?: number } = {}): Promise<{
    items: PanFileItem[];
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: PanFileItem[] }>('GET', '/api/cloud/file/list-recent/', {
      params: {
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 20,
      },
    });
    const payload = this.assertOk(resp, '获取最近文件');
    const items = Array.isArray(payload?.data) ? payload.data : [];
    return { items, raw: payload };
  }

  async listTrashFiles(opts: { page?: number; pageSize?: number } = {}): Promise<{
    items: PanFileItem[];
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: PanFileItem[] }>('GET', '/api/cloud/file/list-trash/', {
      params: {
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 20,
      },
    });
    const payload = this.assertOk(resp, '获取回收站列表');
    const items = Array.isArray(payload?.data) ? payload.data : [];
    return { items, raw: payload };
  }

  // ---------------- 文件操作 ----------------

  async createDirectory(opts: { name: string; parentId?: number; filePath?: string[] }): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/file/create/', {
      body: {
        file_type: 1,
        name: opts.name,
        parent_id: opts.parentId ?? -1,
        file_path: opts.filePath ?? [],
      },
    });
    return this.assertOk(resp, '创建文件夹');
  }

  async renameFile(fileId: number, newName: string): Promise<unknown> {
    const resp = await this.request('POST', '/api/cloud/file/rename/', {
      body: { file_id: fileId, new_name: newName },
    });
    return this.assertOk(resp, '重命名');
  }

  async moveFiles(fileIds: number[], targetParentId: number): Promise<unknown> {
    const resp = await this.request('POST', '/api/cloud/file/move/', {
      body: { file_id_list: fileIds, target_parent_id: targetParentId },
    });
    return this.assertOk(resp, '移动文件');
  }

  async copyFiles(fileIds: number[], targetParentId: number): Promise<unknown> {
    const resp = await this.request('POST', '/api/cloud/file/copy/', {
      body: { file_id_list: fileIds, target_parent_id: targetParentId },
    });
    return this.assertOk(resp, '复制文件');
  }

  async deleteFiles(fileIds: number[]): Promise<unknown> {
    const resp = await this.request('POST', '/api/cloud/file/delete/', {
      body: { file_id_list: fileIds },
    });
    return this.assertOk(resp, '移入回收站');
  }

  async recoverFiles(fileIds: number[]): Promise<unknown> {
    const resp = await this.request('POST', '/api/cloud/file/recover/', {
      body: { file_id_list: fileIds },
    });
    return this.assertOk(resp, '恢复文件');
  }

  async destroyTrash(opts: { fileIds?: number[]; removeAll?: boolean }): Promise<unknown> {
    const body = opts.removeAll ? { remove_all: true } : { file_id_list: opts.fileIds ?? [] };
    const resp = await this.request('POST', '/api/cloud/file/destroy/', { body });
    return this.assertOk(resp, opts.removeAll ? '清空回收站' : '永久删除');
  }

  // ---------------- 下载与预览 ----------------

  async getSignedDownloadUrl(opts: { fileId: number; fileUrl: string }): Promise<{
    signedUrl: string;
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: { signed_file_url?: string } }>(
      'GET',
      '/api/cloud/file/pre-download/',
      {
        params: {
          file_id: opts.fileId,
          file_url: opts.fileUrl,
        },
      },
    );
    const payload = this.assertOk(resp, '获取下载地址');
    const signedUrl = payload?.data?.signed_file_url;
    if (!signedUrl) {
      throw new BidaiApiError('响应中缺少 data.signed_file_url', resp);
    }
    return { signedUrl, raw: payload };
  }

  async downloadToFile(opts: {
    fileId: number;
    fileUrl: string;
    outputPath?: string;
  }): Promise<{ signedUrl: string; outputPath: string; bytes: number }> {
    const { signedUrl } = await this.getSignedDownloadUrl({
      fileId: opts.fileId,
      fileUrl: opts.fileUrl,
    });
    const res = await this.fetchImpl(signedUrl);
    if (!res.ok || !res.body) {
      throw new Error(`下载文件失败 [${res.status}] ${res.statusText}`);
    }
    const urlName = decodeURIComponent(signedUrl.split('?')[0].split('/').pop() || 'download.bin');
    const targetPath = path.resolve(opts.outputPath || urlName);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    const out = fs.createWriteStream(targetPath);
    await pipeline(Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream), out);
    const stat = fs.statSync(targetPath);
    return { signedUrl, outputPath: targetPath, bytes: stat.size };
  }

  async previewDoc(opts: { url: string; page?: number; pageSize?: number }): Promise<{
    urls: string[];
    raw: unknown;
  }> {
    const resp = await this.request<{ data?: { urls?: string[] } }>('GET', '/api/cloud/doc/preview/', {
      params: {
        url: opts.url,
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 3,
      },
    });
    const payload = this.assertOk(resp, '文档预览');
    const urls = Array.isArray(payload?.data?.urls) ? payload.data.urls : [];
    return { urls, raw: payload };
  }

  // ---------------- 上传底层协议 ----------------

  async preCreateUpload(body: {
    md5: string;
    size: number;
    name: string;
    extension: string;
    file_path: string[];
    parent_id?: number;
    for_print?: boolean;
  }): Promise<PreCreateResponseData> {
    const resp = await this.request<{ data?: PreCreateResponseData }>('POST', '/api/async/cloud/file/pre-create/', {
      body,
    });
    const payload = this.assertOk(resp, '上传预创建');
    if (!payload?.data) {
      throw new BidaiApiError('pre-create 返回缺少 data', resp);
    }
    return payload.data;
  }

  async createInstantFile(body: {
    md5: string;
    extension: string;
    file_type: 0;
    name: string;
    file_path: string[];
    check_bytes: string;
    req_id: string;
    parent_id?: number;
    for_print?: boolean;
  }): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/file/create/', { body });
    return this.assertOk(resp, '秒传创建文件');
  }

  async renewUpload(uploadKey: string): Promise<PreCreateResponseData> {
    const resp = await this.request<{ data?: PreCreateResponseData }>('POST', '/api/async/cloud/file/renew-upload/', {
      body: { upload_key: uploadKey },
    });
    const payload = this.assertOk(resp, '续期上传凭证');
    if (!payload?.data) {
      throw new BidaiApiError('renew-upload 返回缺少 data', resp);
    }
    return payload.data;
  }

  async getUploadStatus(uploadKey: string): Promise<unknown> {
    const resp = await this.request('GET', '/api/async/cloud/file/upload-status/', {
      params: { upload_key: uploadKey },
      paramsOutsideSign: true,
    });
    return this.assertOk(resp, '查询上传状态');
  }

  async completeUpload(uploadKey: string): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/file/complete-upload/', {
      body: { upload_key: uploadKey },
    });
    return this.assertOk(resp, '完成上传');
  }

  // ---------------- 分享空间 ----------------

  async listShares(opts: { page?: number; pageSize?: number } = {}): Promise<unknown> {
    const resp = await this.request('GET', '/api/cloud/share/list/', {
      params: { page: opts.page ?? 1, page_size: opts.pageSize ?? 20 },
    });
    return this.assertOk(resp, '获取共享空间列表');
  }

  async getShareInfo(shareId: number): Promise<unknown> {
    const resp = await this.request('GET', '/api/cloud/share/info/', {
      params: { share_id: shareId },
    });
    return this.assertOk(resp, '获取共享空间详情');
  }

  async listShareFiles(opts: { shareId: number; parentId?: number; page?: number; pageSize?: number }): Promise<unknown> {
    const resp = await this.request('GET', '/api/cloud/share/file/list/', {
      params: {
        share_id: opts.shareId,
        parent_id: opts.parentId,
        page: opts.page ?? 1,
        page_size: opts.pageSize ?? 50,
      },
    });
    return this.assertOk(resp, '获取共享文件列表');
  }

  async createShareFolder(opts: {
    fileId: number;
    title: string;
    desc?: string;
    tags: string[];
  }): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/share/create-by-folder/', {
      body: {
        file_id: opts.fileId,
        title: opts.title,
        desc: opts.desc ?? '',
        tags: opts.tags,
      },
    });
    return this.assertOk(resp, '创建共享空间');
  }

  async updateShareFolder(opts: {
    shareId: number;
    title: string;
    desc?: string;
    tags: string[];
  }): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/share/update/', {
      body: {
        share_id: opts.shareId,
        title: opts.title,
        desc: opts.desc ?? '',
        tags: opts.tags,
      },
    });
    return this.assertOk(resp, '更新共享空间');
  }

  async deleteShares(shareIds: number[]): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/share/delete/', {
      body: { share_id_list: shareIds },
    });
    return this.assertOk(resp, '取消共享');
  }

  async starShare(shareId: number): Promise<unknown> {
    const resp = await this.request('GET', '/api/async/cloud/share/star/', {
      params: { share_id: shareId },
    });
    return this.assertOk(resp, '加入共享空间');
  }

  async unstarShare(shareId: number): Promise<unknown> {
    const resp = await this.request('GET', '/api/async/cloud/share/unstar/', {
      params: { share_id: shareId },
    });
    return this.assertOk(resp, '退出共享空间');
  }

  async upvoteShare(opts: { shareId: number; upvoteType?: number; cancel?: boolean }): Promise<unknown> {
    const resp = await this.request('POST', '/api/async/cloud/share/upvote/', {
      body: {
        share_id: opts.shareId,
        upvote_type: opts.upvoteType ?? 0,
        cancel: opts.cancel ?? false,
      },
    });
    return this.assertOk(resp, '共享空间点赞');
  }
}
