import { BidaiClient } from './client.js';
import { payload, unwrap } from './api-helpers.js';

export interface XkwPaper {
  id: string;
  title: string;
  course_id?: number;
  type_id?: number;
  grade_id?: number;
  stage_id?: number;
  org_name?: string | null;
  year?: number;
  question_count?: number;
  create_date?: string;
  update_date?: string;
  tags?: Array<{ id: number; name: string }>;
  [key: string]: unknown;
}

export interface XkwPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface XkwBook {
  book_id: string;
  book_title: string;
  provider_name?: string;
  cover_path?: string;
  resource_count?: number;
  update_status?: string;
  update_time?: string;
  year?: string | number;
  [key: string]: unknown;
}

export interface XkwTopic {
  id: number;
  name: string;
  course_id?: number;
  stage_id?: number;
  child_topic_list?: Array<{ id: number; name: string }>;
  [key: string]: unknown;
}

/** 学科网试卷 / 资源搜索（keyword 生效，page_size 上限以内） */
export async function searchPapers(
  client: BidaiClient,
  opts: { keyword?: string; page?: number; pageSize?: number } = {},
): Promise<XkwPage<XkwPaper>> {
  const resp = await client.request('GET', '/api/cloud/xkw/search/', {
    params: {
      keyword: opts.keyword,
      page: opts.page ?? 1,
      page_size: opts.pageSize ?? 10,
    },
  });
  const raw = payload<Record<string, unknown>>(unwrap(resp, '搜索试卷'));
  return {
    items: (raw.items as XkwPaper[]) ?? [],
    total: Number(raw.total_size ?? 0),
    page: Number(raw.page_index ?? 1),
    pageSize: Number(raw.page_size ?? 10),
    totalPages: Number(raw.total_page ?? 0),
  };
}

/** 学科网教辅书籍搜索 */
export async function searchBooks(
  client: BidaiClient,
  opts: { keyword?: string; page?: number; pageSize?: number } = {},
): Promise<XkwPage<XkwBook>> {
  const resp = await client.request('GET', '/api/cloud/xkw/books/', {
    params: {
      keyword: opts.keyword,
      page: opts.page ?? 1,
      page_size: opts.pageSize ?? 10,
    },
  });
  const raw = payload<Record<string, unknown>>(unwrap(resp, '搜索教辅'));
  return {
    items: (raw.list as XkwBook[]) ?? [],
    total: Number(raw.totalCount ?? 0),
    page: opts.page ?? 1,
    pageSize: opts.pageSize ?? 10,
    totalPages: Number(raw.totalPages ?? 0),
  };
}

/** 按学段列专题（stage_id：2 小学 / 4 高中…） */
export async function listResourceTopics(
  client: BidaiClient,
  opts: { stageId: number; page?: number; pageSize?: number },
): Promise<XkwPage<XkwTopic>> {
  const resp = await client.request('GET', '/api/cloud/xkw/parent-topic-list/', {
    params: {
      stage_id: opts.stageId,
      page: opts.page ?? 1,
      page_size: opts.pageSize ?? 20,
    },
  });
  const raw = payload<Record<string, unknown>>(unwrap(resp, '读取资源专题'));
  return {
    items: (raw.items as XkwTopic[]) ?? [],
    total: Number(raw.total_size ?? 0),
    page: Number(raw.page_index ?? 1),
    pageSize: Number(raw.page_size ?? 20),
    totalPages: Number(raw.total_page ?? 0),
  };
}

/** 试卷预览（返回每页 jpg 地址，无需 VIP） */
export async function previewPaper(
  client: BidaiClient,
  fileId: string,
  opts: { page?: number; pageSize?: number } = {},
): Promise<string[]> {
  const resp = await client.request('GET', '/api/cloud/xkw/file-preview/', {
    params: { file_id: fileId, page: opts.page, page_size: opts.pageSize },
  });
  const raw = payload<Record<string, unknown>>(unwrap(resp, '获取试卷预览'));
  return (raw.urls as string[]) ?? [];
}

/** 下载试卷原件（需要学科网 VIP） */
export async function downloadPaper(client: BidaiClient, fileId: string): Promise<unknown> {
  const resp = await client.request('GET', '/api/cloud/xkw/file-download/', {
    params: { file_id: fileId },
  });
  return unwrap(resp, '下载试卷原件');
}

/** 转存到自己的网盘（需要学科网 VIP） */
export async function savePaperToPan(
  client: BidaiClient,
  opts: { fileId: string; fileExtension: string; parentId?: number },
): Promise<unknown> {
  const body: Record<string, unknown> = {
    file_id: opts.fileId,
    file_extension: opts.fileExtension,
  };
  if (opts.parentId !== undefined) body.parent_id = opts.parentId;
  const resp = await client.request('POST', '/api/cloud/xkw/file-pan-save/', { body });
  return unwrap(resp, '转存到网盘');
}
