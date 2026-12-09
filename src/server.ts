import http from 'node:http';
import { URL } from 'node:url';
import { BidaiApiError, BidaiClient } from './client.js';
import { maskToken } from './config.js';
import { uploadFile } from './upload.js';
import type { ApiBase, BidaiServerOptions, HttpMethod, QueryParams } from './types.js';

export interface RouteResult {
  status: number;
  body: unknown;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    throw new HttpBadRequestError('请求体不是合法 JSON');
  }
}

class HttpBadRequestError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'HttpBadRequestError';
  }
}

function asNumber(val: unknown, fallback?: number): number | undefined {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function requireNumber(val: unknown, field: string): number {
  const n = asNumber(val);
  if (n === undefined) throw new HttpBadRequestError(`缺少或非法的数字参数：${field}`);
  return n;
}

function requireNumberArray(val: unknown, field: string): number[] {
  if (!Array.isArray(val) || val.length === 0) {
    throw new HttpBadRequestError(`缺少非空数字数组参数：${field}`);
  }
  const out = val.map((x) => Number(x));
  if (out.some((x) => !Number.isFinite(x))) {
    throw new HttpBadRequestError(`数组参数包含非法数字：${field}`);
  }
  return out;
}

function requireString(val: unknown, field: string): string {
  if (typeof val !== 'string' || !val.trim()) {
    throw new HttpBadRequestError(`缺少非空字符串参数：${field}`);
  }
  return val.trim();
}

/**
 * 核心 HTTP 路由分发器（与 http.Server 解耦，方便未来挂接到 Express / Fastify / Hono 等框架）。
 */
export async function routeBidaiRequest(
  client: BidaiClient,
  method: string,
  url: URL,
  body: Record<string, unknown>,
): Promise<RouteResult> {
  const m = method.toUpperCase();
  const p = url.pathname.replace(/\/+$/, '') || '/';

  if (m === 'GET' && p === '/health') {
    return {
      status: 200,
      body: {
        ok: true,
        service: 'bidai-cli',
        authenticated: Boolean(client.getToken()),
        token: maskToken(client.getToken()),
      },
    };
  }

  if (m === 'GET' && p === '/api/auth/status') {
    const token = client.getToken();
    if (!token) {
      return { status: 200, body: { ok: true, authenticated: false } };
    }
    const user = await client.getUserInfo();
    return { status: 200, body: { ok: true, authenticated: true, token: maskToken(token), user } };
  }

  if (m === 'GET' && p === '/api/files') {
    const data = await client.listFiles({
      parentId: asNumber(url.searchParams.get('parent_id'), -1),
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 50),
    });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'GET' && p === '/api/files/search') {
    const keyword = requireString(url.searchParams.get('keyword'), 'keyword');
    const data = await client.searchFiles({
      keyword,
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 50),
    });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'GET' && p === '/api/files/recent') {
    const data = await client.listRecentFiles({
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 20),
    });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'GET' && p === '/api/files/trash') {
    const data = await client.listTrashFiles({
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 20),
    });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'POST' && p === '/api/files/mkdir') {
    const name = requireString(body.name, 'name');
    const parentId = asNumber(body.parent_id ?? body.parentId, -1);
    const data = await client.createDirectory({ name, parentId });
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/rename') {
    const fileId = requireNumber(body.file_id ?? body.fileId, 'file_id');
    const newName = requireString(body.new_name ?? body.newName, 'new_name');
    const data = await client.renameFile(fileId, newName);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/move') {
    const fileIds = requireNumberArray(body.file_id_list ?? body.fileIds, 'file_id_list');
    const targetParentId = requireNumber(body.target_parent_id ?? body.targetParentId, 'target_parent_id');
    const data = await client.moveFiles(fileIds, targetParentId);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/copy') {
    const fileIds = requireNumberArray(body.file_id_list ?? body.fileIds, 'file_id_list');
    const targetParentId = requireNumber(body.target_parent_id ?? body.targetParentId, 'target_parent_id');
    const data = await client.copyFiles(fileIds, targetParentId);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/delete') {
    const fileIds = requireNumberArray(body.file_id_list ?? body.fileIds, 'file_id_list');
    const data = await client.deleteFiles(fileIds);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/recover') {
    const fileIds = requireNumberArray(body.file_id_list ?? body.fileIds, 'file_id_list');
    const data = await client.recoverFiles(fileIds);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/files/destroy') {
    const removeAll = Boolean(body.remove_all ?? body.removeAll);
    const fileIds = removeAll ? undefined : requireNumberArray(body.file_id_list ?? body.fileIds, 'file_id_list');
    const data = await client.destroyTrash({ fileIds, removeAll });
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'GET' && p === '/api/files/download-url') {
    const fileId = requireNumber(url.searchParams.get('file_id'), 'file_id');
    const fileUrl = requireString(url.searchParams.get('file_url'), 'file_url');
    const data = await client.getSignedDownloadUrl({ fileId, fileUrl });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'GET' && p === '/api/files/preview') {
    const fileUrl = requireString(url.searchParams.get('url'), 'url');
    const data = await client.previewDoc({
      url: fileUrl,
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 3),
    });
    return { status: 200, body: { ok: true, ...data } };
  }

  if (m === 'POST' && p === '/api/files/upload') {
    const localPath = requireString(body.local_path ?? body.localPath, 'local_path');
    const result = await uploadFile(client, localPath, {
      parentId: asNumber(body.parent_id ?? body.parentId),
      name: typeof body.name === 'string' ? body.name : undefined,
      forPrint: Boolean(body.for_print ?? body.forPrint),
      skipValidation: Boolean(body.skip_validation ?? body.skipValidation),
    });
    return { status: 200, body: { ok: true, data: result } };
  }

  if (m === 'GET' && p === '/api/shares') {
    const data = await client.listShares({
      page: asNumber(url.searchParams.get('page'), 1),
      pageSize: asNumber(url.searchParams.get('page_size'), 20),
    });
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/shares') {
    const fileId = requireNumber(body.file_id ?? body.fileId, 'file_id');
    const title = requireString(body.title, 'title');
    const desc = typeof body.desc === 'string' ? body.desc : '';
    const tags = Array.isArray(body.tags) ? body.tags.map(String) : [];
    const data = await client.createShareFolder({ fileId, title, desc, tags });
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/shares/delete') {
    const shareIds = requireNumberArray(body.share_id_list ?? body.shareIds, 'share_id_list');
    const data = await client.deleteShares(shareIds);
    return { status: 200, body: { ok: true, data } };
  }

  if (m === 'POST' && p === '/api/raw') {
    const rawMethod = requireString(body.method ?? 'GET', 'method').toUpperCase() as HttpMethod;
    const rawPath = requireString(body.path, 'path');
    const base = body.base === 'sync' || body.base === 'async' ? (body.base as ApiBase) : undefined;
    const params = body.params && typeof body.params === 'object' ? (body.params as QueryParams) : undefined;
    const resp = await client.request(rawMethod, rawPath, {
      base,
      params,
      body: body.data,
    });
    return {
      status: resp.status,
      body: {
        ok: resp.ok,
        status: resp.status,
        url: resp.url,
        data: resp.data,
      },
    };
  }

  return {
    status: 404,
    body: {
      ok: false,
      error: `Not Found: ${m} ${p}`,
    },
  };
}

/**
 * 创建可嵌入或独立运行的 HTTP Server，把 BidaiClient 暴露为本地 JSON API。
 */
export function createBidaiServer(client: BidaiClient, options: BidaiServerOptions = {}): http.Server {
  return http.createServer(async (req, res) => {
    const writeJson = (status: number, payload: unknown) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (options.corsOrigin) {
        headers['Access-Control-Allow-Origin'] = options.corsOrigin;
        headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-API-Key';
        headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
      }
      res.writeHead(status, headers);
      res.end(JSON.stringify(payload, null, 2));
    };

    try {
      if (req.method === 'OPTIONS') {
        writeJson(204, {});
        return;
      }

      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const isHealth = req.method === 'GET' && url.pathname.replace(/\/+$/, '') === '/health';

      if (options.apiKey && !isHealth) {
        const authHeader = req.headers.authorization || '';
        const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const xApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
        if (bearer !== options.apiKey && xApiKey !== options.apiKey) {
          writeJson(401, { ok: false, error: 'Unauthorized: invalid API key' });
          return;
        }
      }

      const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readJsonBody(req);
      const result = await routeBidaiRequest(client, req.method || 'GET', url, body);
      writeJson(result.status, result.body);
    } catch (err) {
      if (err instanceof HttpBadRequestError) {
        writeJson(err.status, { ok: false, error: err.message });
        return;
      }
      if (err instanceof BidaiApiError) {
        writeJson(err.status >= 400 ? err.status : 502, {
          ok: false,
          error: err.message,
          upstreamStatus: err.status,
          upstreamData: err.data,
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      writeJson(500, { ok: false, error: message });
    }
  });
}
