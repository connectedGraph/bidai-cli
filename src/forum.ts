import { BidaiClient } from './client.js';
import { asArray, payload, unwrap } from './api-helpers.js';

export interface ForumUser {
  id: number;
  username: string;
  avatar?: string;
  vip_type?: string | null;
  identity?: number;
  [key: string]: unknown;
}

export interface ForumTopic {
  id: number;
  user?: ForumUser;
  content?: string;
  title?: string;
  create_time?: string;
  update_time?: string;
  count?: Record<string, number>;
  hashtag?: unknown;
  [key: string]: unknown;
}

export interface ForumHashtag {
  id: number;
  tag: string;
  description?: string;
  hot?: number;
  [key: string]: unknown;
}

/** 热门帖子 */
export async function hotTopics(client: BidaiClient): Promise<ForumTopic[]> {
  const resp = await client.request('GET', '/api/forum/topic/hot/');
  const data = unwrap(resp, '读取热门帖子') as Record<string, unknown>;
  return (data.topics as ForumTopic[]) ?? [];
}

/**
 * 帖子流。服务端必填 scene + scene_item：
 *   scene=0 & scene_item=<hashtag_id>  话题下的帖子
 *   scene=0 & scene_item=0             全站
 *   scene=1                            关注
 */
export async function listTopics(
  client: BidaiClient,
  opts: { scene?: number; sceneItem?: number | string; page?: number; pageSize?: number } = {},
): Promise<ForumTopic[]> {
  const resp = await client.request('GET', '/api/forum/topic/list/', {
    params: {
      scene: opts.scene ?? 0,
      scene_item: opts.sceneItem ?? 0,
      page: opts.page ?? 1,
      page_size: opts.pageSize ?? 20,
    },
  });
  const data = unwrap(resp, '读取帖子列表') as Record<string, unknown>;
  return (data.topics as ForumTopic[]) ?? [];
}

/** 帖子详情（参数名是 topic，不是 topic_id） */
export async function topicDetail(client: BidaiClient, topicId: number): Promise<Record<string, unknown>> {
  const resp = await client.request('GET', '/api/forum/topic/detail/', {
    params: { topic: topicId },
  });
  return unwrap(resp, '读取帖子详情') as Record<string, unknown>;
}

/** 热门话题标签 */
export async function hotHashtags(client: BidaiClient): Promise<ForumHashtag[]> {
  const resp = await client.request('GET', '/api/forum/hot_hashtag/');
  return asArray<ForumHashtag>(unwrap(resp, '读取热门话题'));
}

/** 话题搜索（参数名是 word） */
export async function searchHashtags(client: BidaiClient, word: string): Promise<ForumHashtag[]> {
  const resp = await client.request('GET', '/api/forum/hashtag/search/', { params: { word } });
  return asArray<ForumHashtag>(unwrap(resp, '搜索话题'));
}

/** 站内资讯 / 文章列表（返回裸数组） */
export async function listArticles(
  client: BidaiClient,
  opts: { page?: number; pageSize?: number } = {},
): Promise<Record<string, unknown>[]> {
  const resp = await client.request('GET', '/api/user/articlenew/', {
    params: { page: opts.page, page_size: opts.pageSize },
  });
  const data = unwrap(resp, '读取资讯');
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : asArray(data);
}

/** 某区块的热门帖子（POST body 需包在 data 里） */
export async function blockHotTopic(client: BidaiClient, topicId: number): Promise<unknown> {
  const resp = await client.request('POST', '/api/forum/block_hot_topic/', {
    body: { data: { topic_id: topicId } },
  });
  return unwrap(resp, '读取区块热门帖');
}

export function summarizeTopic(t: ForumTopic): { id: number; user: string; text: string } {
  const text = String(t.title || t.content || '')
    .replace(/\s+/g, ' ')
    .slice(0, 60);
  return { id: t.id, user: t.user?.username ?? '?', text };
}

export function topicCounts(t: ForumTopic): Record<string, number> {
  const c = payload<Record<string, number>>(t.count);
  return c && typeof c === 'object' ? c : {};
}

/**
 * 发评论 / 回复帖子。
 * 实测 body：{ f_topic, content, resource: [], scene: 0, scene_item: 'middle', extra_data: {} }
 * f_topic 是父帖 id；scene_item 用学段字符串（middle / college / ...）。
 */
export async function replyToTopic(
  client: BidaiClient,
  opts: { topicId: number; content: string; sceneItem?: string },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/forum/topic/create/', {
    body: {
      f_topic: opts.topicId,
      content: opts.content,
      resource: [],
      scene: 0,
      scene_item: opts.sceneItem ?? 'middle',
      extra_data: {},
    },
  });
  return unwrap(resp, '发表评论');
}

/**
 * 发主帖（同一接口，去掉 f_topic）。字段与回复一致，但发主帖会出现在公共时间线，
 * 未做端到端实测，第一次用建议加 --dry-run 看要发的 body。
 */
export async function createTopic(
  client: BidaiClient,
  opts: { content: string; sceneItem?: string; hashtags?: number[] },
): Promise<unknown> {
  const body: Record<string, unknown> = {
    content: opts.content,
    resource: [],
    scene: 0,
    scene_item: opts.sceneItem ?? 'middle',
    extra_data: {},
  };
  if (opts.hashtags?.length) body.hash_tag = opts.hashtags;
  const resp = await client.request('POST', '/api/forum/topic/create/', { body });
  return unwrap(resp, '发表帖子');
}

/** 给帖子加/取消表情（mood）。action: add | del */
export async function setTopicMood(
  client: BidaiClient,
  opts: { topicId: number; mood?: number; action?: 'add' | 'del' },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/forum/topic/mood/', {
    body: { topic: opts.topicId, mood: opts.mood ?? 234, action: opts.action ?? 'add' },
  });
  return unwrap(resp, '操作帖子表情');
}

/** 给帖子评分（1-5） */
export async function rateTopic(
  client: BidaiClient,
  opts: { topicId: number; rate: number },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/forum/rate/', {
    body: { data: { topic_id: opts.topicId, rate: opts.rate } },
  });
  return unwrap(resp, '给帖子评分');
}

/** 收藏/取消收藏帖子（前端菜单叫「收藏帖子」，实际走 follower/topic） */
export async function followTopic(
  client: BidaiClient,
  opts: { topicId: number; follow?: boolean },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/user/follower/topic/', {
    body: { topic_id: opts.topicId, option: opts.follow === false ? 'unfollow' : 'follow' },
  });
  return unwrap(resp, opts.follow === false ? '取消收藏帖子' : '收藏帖子');
}

/** 关注/取关话题标签 */
export async function followHashtag(
  client: BidaiClient,
  opts: { hashtagId: number; follow?: boolean },
): Promise<unknown> {
  const resp = await client.request('POST', '/api/user/follower/hashtag/', {
    body: { hashtag_id: opts.hashtagId, option: opts.follow === false ? 'unfollow' : 'follow' },
  });
  return unwrap(resp, opts.follow === false ? '取消关注话题' : '关注话题');
}

/** 删除自己的帖子（body 顶层 { topic }） */
export async function deleteTopic(client: BidaiClient, topicId: number): Promise<unknown> {
  const resp = await client.request('POST', '/api/forum/topic/delete/', {
    body: { topic: topicId },
  });
  return unwrap(resp, '删除帖子');
}

export interface TopicSummary {
  id: number;
  author: string;
  createdAt?: string;
  text: string;
  images: string[];
  links: string[];
  hashtags: string[];
  comments: number;
  views?: number;
  moods: number;
}

/** 把帖子详情压成「人看得懂」的结构：正文 / 图片 / 链接 / 话题 / 互动。 */
export function summarizeTopicDetail(raw: unknown): TopicSummary {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const t = (rec.topics ?? rec.topic ?? rec) as Record<string, unknown>;
  const user = (t.user ?? {}) as Record<string, unknown>;
  const extra = (t.extra_data ?? {}) as Record<string, unknown>;
  const drive = Array.isArray(extra.drive) ? (extra.drive as Array<Record<string, unknown>>) : [];
  const links = drive
    .map((d) => String(d.url ?? d.link ?? d.href ?? ''))
    .filter((s) => s.length > 0);
  const moodStats = ((t.mood ?? {}) as Record<string, unknown>).stats as Record<string, number> | undefined;
  return {
    id: Number(t.id ?? 0),
    author: String(user.username ?? '?'),
    createdAt: typeof t.created_at === 'string' ? t.created_at : undefined,
    text: String(t.content ?? ''),
    images: Array.isArray(t.resource) ? (t.resource as string[]) : [],
    links,
    hashtags: Array.isArray(t.hash_tag) ? (t.hash_tag as Array<Record<string, unknown>>).map((h) => String(h.tag ?? '')) : [],
    comments: Array.isArray(t.comments) ? t.comments.length : Number(t.count ?? 0),
    views: typeof t.view_count === 'number' ? t.view_count : undefined,
    moods: moodStats ? Object.values(moodStats).reduce((a, b) => a + Number(b || 0), 0) : 0,
  };
}
