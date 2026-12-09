#!/usr/bin/env node
/**
 * 只读接口探测器：用真实 token 批量打只读 GET 路径，记录状态码与响应片段。
 * 用途：不确定参数名时，看服务端 400 detail 怎么说。
 *
 * 用法：node scripts/probe-api.mjs [path ...]
 */
import { loadConfig } from '../dist/src/config.js';
import { BidaiClient } from '../dist/src/client.js';

const ONLY_READONLY = [
  '/api/cloud/file/queue/list/',
  '/api/cloud/share/search/',
  '/api/cloud/share/file/list/',
  '/api/cloud/share/info/',
  '/api/cloud/xkw/books/',
  '/api/cloud/xkw/parent-topic-list/',
  '/api/cloud/xkw/search/',
  '/api/cloud/xkw/file-preview/',
  '/api/cloud/xkw/file-download/',
  '/api/forum/block_hot_topic/',
  '/api/forum/heat_topic/',
  '/api/forum/hot_hashtag/',
  '/api/forum/topic/detail/',
  '/api/forum/topic/hot/',
  '/api/forum/topic/list/',
  '/api/forum/hashtag/search/',
  '/api/search/search_v3/',
  '/api/search/position/',
  '/api/user/articlenew/',
  '/api/user/collection/',
  '/api/user/follower/topic/',
  '/api/user/follower/hashtag/',
  '/api/user/medal/',
  '/api/user/message/',
  '/api/user/notice/',
  '/api/user/test_result/',
  '/api/user/data/core/',
  '/api/user/group-task/fetch/',
];

const paths = process.argv.slice(2).length ? process.argv.slice(2) : ONLY_READONLY;
const cfg = loadConfig();
const client = new BidaiClient({ token: cfg.token });
if (!cfg.token) {
  console.error('没有 token，先 bidai auth login');
  process.exit(1);
}

const variants = [
  {},
  { page: 1, page_size: 3 },
  { page: 1, pageSize: 3 },
];

for (const p of paths) {
  let printed = false;
  for (const params of variants) {
    let line;
    try {
      const resp = await client.request('GET', p, { params });
      line = `[${resp.status}] ${JSON.stringify(resp.data).slice(0, 400)}`;
      if (resp.status === 200) {
        console.log(`${p}  ${JSON.stringify(params)}  ${line}`);
        printed = true;
        break;
      }
    } catch (e) {
      line = `[ERR] ${String(e.message).slice(0, 300)}`;
    }
    if (!printed) console.log(`${p}  ${JSON.stringify(params)}  ${line}`);
    printed = false;
  }
}
