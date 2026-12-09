import { BidaiApiError, findScalarByKeys } from './client.js';
import { BidaiClient } from './client.js';
import type { ApiResponse } from './types.js';

/** 统一把 4xx/5xx 转成 BidaiApiError，并尽量抽出服务端 detail。 */
export function unwrap<T>(resp: ApiResponse<T>, action: string): T {
  if (resp.status === 401) {
    throw new BidaiApiError(
      `${action}需要登录（401）。请先执行 \`bidai auth login\` 或 \`bidai auth token <token>\``,
      resp,
    );
  }
  if (!resp.ok) {
    const detail = findScalarByKeys(resp.data, ['detail', 'message', 'msg']);
    throw new BidaiApiError(`${action}失败 [${resp.status}]${detail ? `: ${detail}` : ''}`, resp);
  }
  return resp.data;
}

/** 服务端包络不统一：有的返回 {code,data}，有的直接给对象。 */
export function payload<T = unknown>(data: unknown): T {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    if ('data' in rec) return rec.data as T;
  }
  return data as T;
}

export function asArray<T = unknown>(data: unknown, key?: string): T[] {
  const body = payload<unknown>(data);
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (key && Array.isArray(rec[key])) return rec[key] as T[];
    for (const k of ['items', 'list', 'topics', 'data', 'results']) {
      if (Array.isArray(rec[k])) return rec[k] as T[];
    }
  }
  return [];
}

export function pickFirstString(node: unknown, keys: readonly string[]): string | undefined {
  const hit = findScalarByKeys(node, keys);
  return hit === undefined ? undefined : String(hit);
}

export function clientFrom(client: BidaiClient): BidaiClient {
  return client;
}
