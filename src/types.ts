export type ApiBase = 'sync' | 'async';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

export type QueryValue = string | number | boolean | null | undefined | Array<string | number | boolean | null | undefined>;
export type QueryParams = Record<string, QueryValue>;

export interface BidaiConfig {
  token?: string;
  phone?: string;
  savedAt?: number;
}

export interface BidaiClientOptions {
  token?: string;
  syncBaseUrl?: string;
  asyncBaseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
  /** 可选自定义 fetch，便于测试或代理注入 */
  fetchImpl?: typeof fetch;
}

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  rawText: string;
  data: T;
}

export interface PanFileItem {
  id: number;
  name: string;
  /** 0 = 文件, 1 = 文件夹 */
  file_type: number;
  extension?: string;
  size?: number;
  file_url?: string;
  parent_id?: number;
  create_time?: string | number;
  update_time?: string | number;
  is_sharing?: boolean;
  [key: string]: unknown;
}

export interface CosTemporaryCredentials {
  tmpSecretId: string;
  tmpSecretKey: string;
  sessionToken: string;
}

export interface CosCredentialBundle {
  credentials: CosTemporaryCredentials;
  startTime?: number;
  expiredTime?: number;
}

export interface PreCreateResponseData {
  exist: boolean;
  /** 秒传校验字段（exist === true） */
  check_bytes_start?: number;
  check_bytes_end?: number;
  req_id?: string;
  /** COS 直传字段（exist === false） */
  bucket_name?: string;
  region?: string;
  allow_prefix?: string;
  credential?: CosCredentialBundle;
  [key: string]: unknown;
}

export interface UploadOptions {
  parentId?: number;
  filePath?: string[];
  forPrint?: boolean;
  name?: string;
  /** 是否跳过前端白名单/大小限制校验（默认 false） */
  skipValidation?: boolean;
  onProgress?: (info: { loaded: number; total: number; percent: number; speed?: number }) => void;
}

export interface UploadResult {
  mode: 'instant' | 'cos';
  name: string;
  size: number;
  md5: string;
  extension: string;
  uploadKey?: string;
  response: unknown;
}

export interface BidaiServerOptions {
  host?: string;
  port?: number;
  /** 若设置，所有非 /health 请求需带 Authorization: Bearer <apiKey> 或 X-API-Key */
  apiKey?: string;
  /** 允许的 CORS Origin（不设则不输出 CORS 头） */
  corsOrigin?: string;
}
