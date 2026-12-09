import { BidaiClient } from './client.js';
import { payload, unwrap } from './api-helpers.js';
import type { PanFileItem } from './types.js';

/** 打印队列 */
export async function listPrintQueue(client: BidaiClient): Promise<Record<string, unknown>[]> {
  const resp = await client.request('GET', '/api/cloud/file/queue/list/');
  const data = payload<unknown>(unwrap(resp, '读取打印队列'));
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

/** 共享空间搜索（别人分享的文件夹） */
export async function searchShares(
  client: BidaiClient,
  opts: { keyword: string; page?: number; pageSize?: number },
): Promise<Record<string, unknown>[]> {
  const resp = await client.request('GET', '/api/cloud/share/search/', {
    params: { keyword: opts.keyword, page: opts.page ?? 1, page_size: opts.pageSize ?? 10 },
  });
  const body = payload<unknown>(unwrap(resp, '搜索共享空间'));
  if (Array.isArray(body)) return body as Record<string, unknown>[];
  const rec = (body ?? {}) as Record<string, unknown>;
  for (const k of ['data', 'list', 'items']) {
    if (Array.isArray(rec[k])) return rec[k] as Record<string, unknown>[];
  }
  return [];
}

/** 共享空间详情 */
export async function shareInfo(
  client: BidaiClient,
  shareId: number,
): Promise<Record<string, unknown>> {
  const resp = await client.request('GET', '/api/cloud/share/info/', {
    params: { share_id: shareId },
  });
  return payload<Record<string, unknown>>(unwrap(resp, '读取共享空间'));
}

/**
 * 共享空间里的文件列表。
 * parent_id 必须用 share.info 里的 share_file_id，传 -1 会报「不存在的parent」。
 */
export async function shareFiles(
  client: BidaiClient,
  opts: { shareId: number; parentId?: number; page?: number; pageSize?: number },
): Promise<{ parentId: number; items: PanFileItem[] }> {
  let parentId = opts.parentId;
  if (parentId === undefined) {
    const info = await shareInfo(client, opts.shareId);
    const root = info.share_file_id;
    if (typeof root !== 'number') throw new Error('共享空间里没找到 share_file_id，无法列目录');
    parentId = root;
  }
  const resp = await client.request('GET', '/api/cloud/share/file/list/', {
    params: {
      share_id: opts.shareId,
      parent_id: parentId,
      page: opts.page ?? 1,
      page_size: opts.pageSize ?? 50,
    },
  });
  const data = payload<unknown>(unwrap(resp, '读取共享文件'));
  return { parentId, items: Array.isArray(data) ? (data as PanFileItem[]) : [] };
}

/**
 * 把共享空间里的文件导入自己网盘（免学科网 VIP，这是分享下载的可行路径）。
 * 字段是顶层的，不要包 data。
 */
export async function importShareFiles(
  client: BidaiClient,
  opts: { shareId: number; targetParentId?: number; fileIds: number[] },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/cloud/share/import/', {
    body: {
      share_id: opts.shareId,
      target_parent_id: opts.targetParentId ?? -1,
      file_id_list: opts.fileIds,
    },
  });
  return unwrap(resp, '导入共享文件');
}

/** 把网盘文件加入云打印队列 */
export async function addToPrintQueue(client: BidaiClient, fileId: number): Promise<unknown> {
  const resp = await client.request('POST', '/api/cloud/file/queue/add/', {
    body: { file_id: fileId },
  });
  return unwrap(resp, '加入打印队列');
}

/** 从云打印队列移除（按队列项 id，不是 file id） */
export async function removeFromPrintQueue(client: BidaiClient, queueIds: number[]): Promise<unknown> {
  const resp = await client.request('POST', '/api/cloud/file/queue/remove/', {
    body: { queue_id_list: queueIds },
  });
  return unwrap(resp, '移出打印队列');
}
