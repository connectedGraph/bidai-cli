import crypto from 'node:crypto';
import type { HttpMethod, QueryParams } from './types.js';

/**
 * 从线上前端 cloud-spa.js (rA) 与 h5-index.js (uni.$getAdditionals) 提取的签名盐表。
 * 索引规则：ts % 5
 */
export const SIGN_KEYS = [
  'SXx$dF+4mwJA@Mt8',
  't!60uANswex@VP2x',
  'WXKkA7SPJ@3sFDge',
  'mkDRx0h2Tgo&2kmo',
  'mtcX=TK$I!7bPX6U',
] as const;

/**
 * 与前端 `qe(params)` 保持 1:1 一致的查询串序列化：
 * - 忽略 null / undefined
 * - 数组展开为多个同名 `k=v`
 * - 对所有 `k=v` 字符串做字典序排序
 * - 非空时返回 `?a=1&b=2`
 */
export function buildSortedQuery(params?: QueryParams): string {
  if (!params) return '';
  const pairs: string[] = [];
  for (const key of Object.keys(params)) {
    const val = params[key];
    if (val === null || val === undefined) continue;
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item === null || item === undefined) continue;
        pairs.push(`${key}=${String(item)}`);
      }
    } else {
      pairs.push(`${key}=${String(val)}`);
    }
  }
  pairs.sort();
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

/**
 * 生成 32 位无连字符 UUID v4，与前端 ZE() 等价。
 */
export function generateNonce(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

export interface SignHeaders {
  nonce: string;
  sign: string;
  ts: string;
}

/**
 * 计算前端请求拦截器 `rA(config)` 生成的签名头 `{ nonce, sign, ts }`。
 *
 * 前端签名原文规则：
 *   bodyStr = (method in ['post', 'delete']) ? JSON.stringify(body) : (method === 'get' ? '' : String(body ?? ''))
 *   payload = `${ts}${nonce}${pathWithQuery}${bodyStr}`
 *   sign    = HMAC-SHA1(payload, SIGN_KEYS[ts % 5]).hex()
 */
export function signRequest(opts: {
  method: HttpMethod;
  /** 含查询串的相对路径，例如 `/api/cloud/file/list/?page=1&page_size=50&parent_id=-1` */
  urlPath: string;
  body?: unknown;
  /** 可注入用于单测 */
  ts?: number;
  nonce?: string;
}): SignHeaders {
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const nonce = opts.nonce ?? generateNonce();
  const method = opts.method.toLowerCase();

  let bodyStr = '';
  if (method === 'post' || method === 'delete') {
    bodyStr = opts.body === undefined ? 'undefined' : JSON.stringify(opts.body);
  } else if (method === 'get') {
    bodyStr = '';
  } else if (opts.body !== undefined && opts.body !== null) {
    bodyStr = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }

  const key = SIGN_KEYS[ts % SIGN_KEYS.length];
  const payload = `${ts}${nonce}${opts.urlPath}${bodyStr}`;
  const sign = crypto.createHmac('sha1', key).update(payload, 'utf8').digest('hex');

  return {
    nonce,
    sign,
    ts: String(ts),
  };
}
