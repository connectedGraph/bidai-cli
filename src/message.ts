import { BidaiClient } from './client.js';
import { payload, unwrap } from './api-helpers.js';

export interface MessageItem {
  id: number;
  user?: number | { id?: number; username?: string; avatar?: string };
  extra_info?: Record<string, unknown>;
  content?: string;
  create_time?: string;
  [key: string]: unknown;
}

/** 消息列表 */
export async function listMessages(
  client: BidaiClient,
  opts: { page?: number; pageSize?: number } = {},
): Promise<MessageItem[]> {
  const resp = await client.request('GET', '/api/user/message/', {
    params: { page: opts.page ?? 1, page_size: opts.pageSize ?? 20 },
  });
  const data = payload<unknown>(unwrap(resp, '读取消息'));
  return Array.isArray(data) ? (data as MessageItem[]) : [];
}

/** 未读数（返回 data 数字 + counts 分项） */
export async function messageCount(client: BidaiClient): Promise<{ total: number; counts: Record<string, number> }> {
  const resp = await client.request('GET', '/api/user/message/count/');
  const data = unwrap(resp, '读取未读数') as Record<string, unknown>;
  return {
    total: Number(data.data ?? 0),
    counts: (data.counts as Record<string, number>) ?? {},
  };
}

/** 系统通知 */
export async function listNotices(client: BidaiClient): Promise<Record<string, unknown>[]> {
  const resp = await client.request('GET', '/api/user/notice/');
  const data = payload<unknown>(unwrap(resp, '读取通知'));
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

/** 标记消息已读/消费（body 形态未实测，失败时用 raw 兜底） */
export async function consumeMessages(client: BidaiClient, ids: number[]): Promise<unknown> {
  const resp = await client.request('POST', '/api/user/message/consume/', {
    body: { message_id: ids },
  });
  return unwrap(resp, '标记消息已读');
}

/** 清空消息 */
export async function cleanMessages(client: BidaiClient): Promise<unknown> {
  const resp = await client.request('POST', '/api/user/message/clean/', { body: {} });
  return unwrap(resp, '清空消息');
}

export function messageText(m: MessageItem): string {
  const extra = m.extra_info ?? {};
  const parts = [m.content, extra.content, extra.text, extra.title].filter(
    (x): x is string => typeof x === 'string' && x.length > 0,
  );
  return (parts[0] ?? '').replace(/\s+/g, ' ').slice(0, 60);
}

export function messageFrom(m: MessageItem): string {
  const u = m.user;
  if (u && typeof u === 'object' && typeof u.username === 'string') return u.username;
  const eu = m.extra_info?.user;
  if (eu && typeof eu === 'object') {
    const name = (eu as Record<string, unknown>).username;
    if (typeof name === 'string') return name;
  }
  return typeof u === 'number' ? `#${u}` : '系统';
}
