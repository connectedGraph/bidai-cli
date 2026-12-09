#!/usr/bin/env node
import readline from 'node:readline/promises';
import fs from 'node:fs';
import path from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { Command } from 'commander';
import { BidaiApiError, BidaiClient } from './client.js';
import {
  extractTokenFromInput,
  getConfigFile,
  loadConfig,
  maskToken,
  resolveToken,
  saveConfig,
} from './config.js';
import { createBidaiServer } from './server.js';
import { uploadFile } from './upload.js';
import { downloadPaper, listResourceTopics, previewPaper, savePaperToPan, searchBooks, searchPapers } from './xkw.js';
import {
  createTopic,
  deleteTopic,
  followHashtag,
  followTopic,
  hotHashtags,
  hotTopics,
  listArticles,
  listTopics,
  rateTopic,
  replyToTopic,
  searchHashtags,
  setTopicMood,
  summarizeTopic,
  summarizeTopicDetail,
  topicCounts,
  topicDetail,
} from './forum.js';
import {
  cleanMessages,
  consumeMessages,
  listMessages,
  listNotices,
  messageCount,
  messageFrom,
  messageText,
} from './message.js';
import {
  addToPrintQueue,
  importShareFiles,
  listPrintQueue,
  removeFromPrintQueue,
  searchShares,
  shareFiles,
  shareInfo,
} from './pan-extras.js';
import type { ApiBase, HttpMethod, PanFileItem, QueryParams } from './types.js';

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function parseKvPairs(items: string[] = []): QueryParams {
  const out: QueryParams = {};
  for (const item of items) {
    const eq = item.indexOf('=');
    if (eq === -1) {
      throw new Error(`--params 需要 key=value 格式：${item}`);
    }
    const k = item.slice(0, eq);
    const v = item.slice(eq + 1);
    const prev = out[k];
    if (prev === undefined) {
      out[k] = v;
    } else if (Array.isArray(prev)) {
      prev.push(v);
    } else {
      out[k] = [prev, v];
    }
  }
  return out;
}

function parseIds(ids: string[]): number[] {
  const nums = ids.map((s) => Number(s));
  if (nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`包含非法数字 ID：${ids.join(', ')}`);
  }
  return nums;
}

function printFileRow(item: PanFileItem): void {
  const kind = item.file_type === 1 ? 'DIR ' : (item.extension || 'FILE').toUpperCase().slice(0, 4).padEnd(4);
  const size = item.file_type === 1 ? '-' : formatBytes(item.size);
  const idStr = String(item.id).padStart(10);
  console.log(`${idStr}  ${kind}  ${size.padStart(9)}  ${item.name}`);
}

function printFileTable(items: PanFileItem[]): void {
  if (items.length === 0) {
    console.log('(空)');
    return;
  }
  for (const item of items) printFileRow(item);
}

function collectOption(val: string, prev: string[]): string[] {
  return [...prev, val];
}

function makeClient(program: Command): BidaiClient {
  const opts = program.opts<{ token?: string }>();
  return new BidaiClient({ token: resolveToken(opts.token) });
}

function isJsonMode(program: Command, cmdOpts?: { json?: boolean }): boolean {
  return Boolean(cmdOpts?.json || program.opts<{ json?: boolean }>().json);
}

function printJson(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

function printShareRow(s: Record<string, unknown>): void {
  const user = s.user as { username?: string } | undefined;
  const tags = Array.isArray(s.tags) ? (s.tags as unknown[]).join('/') : '';
  const up = s.upvote_count ?? '';
  console.log(
    `${String(s.id).padStart(7)}  ${String(user?.username ?? '?').padEnd(14)}  ${String(up).padStart(4)}赞  ${s.title}${tags ? `  [${tags}]` : ''}`,
  );
}

async function main(): Promise<void> {
  const program = new Command();

  program
    .name('bidai')
    .description('笔袋（gaojiua.com）网盘 CLI / HTTP Server（非官方）')
    .version('0.2.0')
    .option('--token <token>', '临时覆盖 token（默认读 $BIDAI_TOKEN 或 ~/.config/bidai-cli/config.json）')
    .option('--json', '以原始 JSON 输出');

  // ---------------- auth ----------------
  const auth = program.command('auth').description('登录与凭证管理');

  auth
    .command('send-code')
    .description('发送登录短信验证码')
    .requiredOption('--phone <phone>', '手机号')
    .action(async (opts: { phone: string }) => {
      const client = makeClient(program);
      const data = await client.sendVerifyCode(opts.phone);
      if (isJsonMode(program)) return printJson(data);
      console.log(`验证码已发送到 ${opts.phone}`);
    });

  auth
    .command('login')
    .description('手机号 + 短信验证码登录并保存 token')
    .option('--phone <phone>', '手机号')
    .option('--code <code>', '短信验证码（省略则交互输入）')
    .action(async (opts: { phone?: string; code?: string }) => {
      const cfg = loadConfig();
      const phone = opts.phone || cfg.phone;
      if (!phone) {
        throw new Error('缺少手机号：请传 --phone 138xxxxxxxx');
      }
      let code = opts.code;
      if (!code) {
        const rl = readline.createInterface({ input, output });
        try {
          code = (await rl.question('短信验证码：')).trim();
        } finally {
          rl.close();
        }
      }
      const client = makeClient(program);
      const { token, raw } = await client.loginWithCode(phone, code);
      saveConfig({ ...cfg, token, phone, savedAt: Math.floor(Date.now() / 1000) });
      if (isJsonMode(program)) return printJson(raw);
      console.log(`登录成功，凭证已写入 ${getConfigFile()} (${maskToken(token)})`);
    });

  auth
    .command('token <value>')
    .description('直接保存 bidai-token（支持粘贴整条 Cookie）')
    .action((value: string) => {
      const token = extractTokenFromInput(value);
      if (!token) throw new Error('空 token');
      const cfg = loadConfig();
      saveConfig({ ...cfg, token, savedAt: Math.floor(Date.now() / 1000) });
      console.log(`已保存 token ${maskToken(token)} → ${getConfigFile()}`);
    });

  auth
    .command('status')
    .description('查看本地凭证并在线校验 /api/user/info/')
    .action(async () => {
      const cfg = loadConfig();
      const client = makeClient(program);
      const token = client.getToken();
      if (!token) {
        if (isJsonMode(program)) {
          return printJson({ configFile: getConfigFile(), authenticated: false });
        }
        console.log(`配置文件: ${getConfigFile()}`);
        console.log(`手机号  : ${cfg.phone || '(未记录)'}`);
        console.log(`token   : (未登录)`);
        return;
      }
      try {
        const user = await client.getUserInfo();
        if (isJsonMode(program)) return printJson({ authenticated: true, token: maskToken(token), user });
        console.log(`配置文件: ${getConfigFile()}`);
        console.log(`手机号  : ${cfg.phone || '(未记录)'}`);
        console.log(`token   : ${maskToken(token)}`);
        console.log(`在线校验: OK`);
      } catch (err) {
        if (err instanceof BidaiApiError && err.status === 401) {
          if (isJsonMode(program)) return printJson({ authenticated: false, status: 401 });
          console.log(`配置文件: ${getConfigFile()}`);
          console.log(`token   : ${maskToken(token)}`);
          console.log(`在线校验: 401 —— token 已失效，请重新登录`);
          return;
        }
        throw err;
      }
    });

  auth
    .command('logout')
    .description('清除本地 token')
    .action(() => {
      const cfg = loadConfig();
      delete cfg.token;
      saveConfig(cfg);
      console.log('已清除本地 token（服务端不撤销）');
    });

  // ---------------- 文件浏览 ----------------
  program
    .command('ls [parentId]')
    .description('列出网盘目录（默认根目录 parent_id=-1）')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '50')
    .action(async (parentId: string | undefined, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const { items, raw } = await client.listFiles({
        parentId: parentId !== undefined ? Number(parentId) : -1,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(raw);
      printFileTable(items);
    });

  program
    .command('search <keyword>')
    .description('搜索网盘文件')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '50')
    .action(async (keyword: string, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const { items, raw } = await client.searchFiles({
        keyword,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(raw);
      printFileTable(items);
    });

  program
    .command('recent')
    .description('查看最近使用的文件')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const { items, raw } = await client.listRecentFiles({
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(raw);
      printFileTable(items);
    });

  program
    .command('trash')
    .description('查看回收站列表')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const { items, raw } = await client.listTrashFiles({
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(raw);
      printFileTable(items);
    });

  // ---------------- 文件操作 ----------------
  program
    .command('mkdir <name>')
    .description('创建文件夹')
    .option('--parent <id>', '父目录 ID（默认 -1 根目录）', '-1')
    .action(async (name: string, opts: { parent: string }) => {
      const client = makeClient(program);
      const data = await client.createDirectory({ name, parentId: Number(opts.parent) });
      if (isJsonMode(program)) return printJson(data);
      console.log(`已创建文件夹：${name}`);
    });

  program
    .command('rename <fileId> <newName>')
    .description('重命名文件或文件夹')
    .action(async (fileId: string, newName: string) => {
      const client = makeClient(program);
      const data = await client.renameFile(Number(fileId), newName);
      if (isJsonMode(program)) return printJson(data);
      console.log(`已重命名 #${fileId} → ${newName}`);
    });

  program
    .command('mv <targetParentId> <fileIds...>')
    .description('移动一个或多个文件到目标文件夹')
    .action(async (targetParentId: string, fileIds: string[]) => {
      const client = makeClient(program);
      const data = await client.moveFiles(parseIds(fileIds), Number(targetParentId));
      if (isJsonMode(program)) return printJson(data);
      console.log(`已移动 ${fileIds.length} 项到目录 #${targetParentId}`);
    });

  program
    .command('cp <targetParentId> <fileIds...>')
    .description('复制一个或多个文件到目标文件夹')
    .action(async (targetParentId: string, fileIds: string[]) => {
      const client = makeClient(program);
      const data = await client.copyFiles(parseIds(fileIds), Number(targetParentId));
      if (isJsonMode(program)) return printJson(data);
      console.log(`已复制 ${fileIds.length} 项到目录 #${targetParentId}`);
    });

  program
    .command('rm <fileIds...>')
    .description('移入回收站')
    .action(async (fileIds: string[]) => {
      const client = makeClient(program);
      const data = await client.deleteFiles(parseIds(fileIds));
      if (isJsonMode(program)) return printJson(data);
      console.log(`已将 ${fileIds.length} 项移入回收站`);
    });

  program
    .command('recover <fileIds...>')
    .description('从回收站恢复文件')
    .action(async (fileIds: string[]) => {
      const client = makeClient(program);
      const data = await client.recoverFiles(parseIds(fileIds));
      if (isJsonMode(program)) return printJson(data);
      console.log(`已恢复 ${fileIds.length} 项`);
    });

  program
    .command('destroy [fileIds...]')
    .description('永久删除回收站中的文件（或 --all 清空回收站）')
    .option('--all', '清空整个回收站')
    .action(async (fileIds: string[], opts: { all?: boolean }) => {
      const client = makeClient(program);
      if (!opts.all && fileIds.length === 0) {
        throw new Error('请提供要永久删除的 fileIds，或使用 --all 清空回收站');
      }
      const data = await client.destroyTrash({
        removeAll: Boolean(opts.all),
        fileIds: opts.all ? undefined : parseIds(fileIds),
      });
      if (isJsonMode(program)) return printJson(data);
      console.log(opts.all ? '已清空回收站' : `已永久删除 ${fileIds.length} 项`);
    });

  // ---------------- 下载 / 预览 / 上传 ----------------
  program
    .command('dl <fileId>')
    .description('获取签名地址并下载文件')
    .requiredOption('--url <fileUrl>', '文件项中的 file_url（可由 bidai ls --json 获取）')
    .option('-o, --output <path>', '本地输出路径')
    .option('--url-only', '仅输出签名后的下载链接')
    .action(async (fileId: string, opts: { url: string; output?: string; urlOnly?: boolean }) => {
      const client = makeClient(program);
      if (opts.urlOnly) {
        const res = await client.getSignedDownloadUrl({ fileId: Number(fileId), fileUrl: opts.url });
        if (isJsonMode(program)) return printJson(res.raw);
        console.log(res.signedUrl);
        return;
      }
      const res = await client.downloadToFile({
        fileId: Number(fileId),
        fileUrl: opts.url,
        outputPath: opts.output,
      });
      if (isJsonMode(program)) return printJson(res);
      console.log(`下载完成：${res.outputPath} (${formatBytes(res.bytes)})`);
    });

  program
    .command('preview <fileUrl>')
    .description('获取文档预览图片链接（默认前 3 页）')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '页数', '3')
    .action(async (fileUrl: string, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const res = await client.previewDoc({
        url: fileUrl,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(res.raw);
      for (const u of res.urls) console.log(u);
    });

  program
    .command('upload <localPath>')
    .description('上传本地文件（自动支持秒传 + 腾讯云 COS 分片直传 + 凭证续期）')
    .option('--parent <id>', '目标目录 ID（默认 -1 根目录，--for-print 时默认 -2）')
    .option('--name <filename>', '覆盖上传后的文件名')
    .option('--for-print', '上传到打印文件目录')
    .option('--skip-validation', '跳过扩展名与大小白名单检查')
    .action(async (localPath: string, opts: {
      parent?: string;
      name?: string;
      forPrint?: boolean;
      skipValidation?: boolean;
    }) => {
      const client = makeClient(program);
      let lastPct = -1;
      const result = await uploadFile(client, localPath, {
        parentId: opts.parent !== undefined ? Number(opts.parent) : undefined,
        name: opts.name,
        forPrint: Boolean(opts.forPrint),
        skipValidation: Boolean(opts.skipValidation),
        onProgress: ({ percent }) => {
          if (isJsonMode(program)) return;
          const pct = Math.floor(percent * 100);
          if (pct !== lastPct && (pct % 10 === 0 || pct === 100)) {
            lastPct = pct;
            process.stderr.write(`\r上传进度: ${pct}%`);
            if (pct === 100) process.stderr.write('\n');
          }
        },
      });
      if (isJsonMode(program)) return printJson(result);
      console.log(
        `上传成功 [${result.mode === 'instant' ? '秒传' : 'COS直传'}]：${result.name} (${formatBytes(result.size)}, md5=${result.md5})`,
      );
    });

  // ---------------- 分享空间 ----------------
  const share = program.command('share').description('共享空间管理');

  share
    .command('ls')
    .description('列出共享空间')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const data = await client.listShares({ page: Number(opts.page), pageSize: Number(opts.pageSize) });
      printJson(data);
    });

  share
    .command('create <folderId>')
    .description('将文件夹创建为共享空间')
    .requiredOption('--title <title>', '共享空间名称')
    .option('--desc <desc>', '描述信息', '')
    .option('--tag <tag>', '标签（可重复多次）', collectOption, [])
    .action(async (folderId: string, opts: { title: string; desc: string; tag: string[] }) => {
      const client = makeClient(program);
      const data = await client.createShareFolder({
        fileId: Number(folderId),
        title: opts.title,
        desc: opts.desc,
        tags: opts.tag,
      });
      printJson(data);
    });

  share
    .command('rm <shareIds...>')
    .description('取消共享空间')
    .action(async (shareIds: string[]) => {
      const client = makeClient(program);
      const data = await client.deleteShares(parseIds(shareIds));
      printJson(data);
    });

  share
    .command('search <keyword>')
    .description('搜索别人共享的文件夹')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '10')
    .action(async (keyword: string, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const list = await searchShares(client, {
        keyword,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(list);
      for (const s of list) printShareRow(s);
      console.log(`\n共 ${list.length} 条`);
    });

  share
    .command('info <shareId>')
    .description('查看共享空间详情')
    .action(async (shareId: string) => {
      const client = makeClient(program);
      printJson(await shareInfo(client, Number(shareId)));
    });

  share
    .command('files <shareId> [parentId]')
    .description('浏览共享空间里的文件（不传 parentId 则用根目录 share_file_id）')
    .option('-n, --page-size <n>', '每页条数', '50')
    .action(async (shareId: string, parentId: string | undefined, opts: { pageSize: string }) => {
      const client = makeClient(program);
      const { items } = await shareFiles(client, {
        shareId: Number(shareId),
        parentId: parentId === undefined ? undefined : Number(parentId),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(items);
      for (const it of items) printFileRow(it);
    });

  share
    .command('import <shareId> <fileIds...>')
    .description('把共享空间里的文件导入自己网盘（免 VIP）')
    .option('--to <parentId>', '导入到哪个文件夹（默认根目录 -1）')
    .action(async (shareId: string, fileIds: string[], opts: { to?: string }) => {
      const client = makeClient(program);
      const data = await importShareFiles(client, {
        shareId: Number(shareId),
        targetParentId: opts.to === undefined ? undefined : Number(opts.to),
        fileIds: parseIds(fileIds),
      });
      printJson(data);
      console.log(`已导入 ${fileIds.length} 项到 #${opts.to ?? '-1'}`);
    });

  // ---------------- 学习资源 / 试卷（学科网） ----------------
  const res = program.command('res').description('学习资源 / 试卷（学科网）');

  res
    .command('search <keyword>')
    .description('搜索试卷')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '10')
    .action(async (keyword: string, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const page = await searchPapers(client, {
        keyword,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(page);
      for (const it of page.items) {
        console.log(
          `${String(it.id).padStart(16)}  ${String(it.question_count ?? '-').padStart(3)}题  ${it.title}`,
        );
      }
      console.log(`\n共 ${page.total} 条，第 ${page.page}/${page.totalPages} 页`);
    });

  res
    .command('books <keyword>')
    .description('搜索教辅书籍')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '10')
    .action(async (keyword: string, opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const page = await searchBooks(client, {
        keyword,
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(page);
      for (const b of page.items) {
        console.log(`${b.book_id.slice(0, 12)}…  ${String(b.resource_count ?? '-').padStart(3)}份  ${b.book_title}`);
      }
      console.log(`\n共 ${page.total} 条，第 ${page.page}/${page.totalPages} 页`);
    });

  res
    .command('topics')
    .description('按学段列出资源专题')
    .requiredOption('--stage <id>', '学段 id（2 小学 / 4 高中 …）')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { stage: string; page: string; pageSize: string }) => {
      const client = makeClient(program);
      const page = await listResourceTopics(client, {
        stageId: Number(opts.stage),
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(page);
      for (const t of page.items) {
        const kids = (t.child_topic_list ?? []).map((c) => c.name).slice(0, 3).join('、');
        console.log(`${String(t.id).padStart(6)}  ${t.name}${kids ? `  （${kids}…）` : ''}`);
      }
      console.log(`\n共 ${page.total} 条`);
    });

  res
    .command('preview <fileId>')
    .description('下载试卷预览图（无需学科网 VIP）')
    .option('-o, --output <dir>', '输出目录')
    .option('-p, --page <n>', '起始页')
    .option('-n, --page-size <n>', '页数')
    .action(async (fileId: string, opts: { output?: string; page?: string; pageSize?: string }) => {
      const client = makeClient(program);
      const urls = await previewPaper(client, fileId, {
        page: opts.page ? Number(opts.page) : undefined,
        pageSize: opts.pageSize ? Number(opts.pageSize) : undefined,
      });
      if (isJsonMode(program)) return printJson(urls);
      const dir = opts.output || `bidai-preview-${fileId}`;
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < urls.length; i++) {
        const file = path.join(dir, `${i + 1}.jpg`);
        const r = await fetch(urls[i]);
        if (!r.ok) throw new Error(`下载预览图失败 [${r.status}] ${urls[i]}`);
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        console.log(`已保存 ${file}`);
      }
      console.log(`\n共 ${urls.length} 页 → ${dir}`);
    });

  res
    .command('save <fileId>')
    .description('把试卷转存到自己的网盘（需要学科网 VIP）')
    .requiredOption('--ext <ext>', '文件扩展名，如 pdf')
    .option('--parent <id>', '目标文件夹 id（默认根目录）')
    .action(async (fileId: string, opts: { ext: string; parent?: string }) => {
      const client = makeClient(program);
      const data = await savePaperToPan(client, {
        fileId,
        fileExtension: opts.ext,
        parentId: opts.parent === undefined ? undefined : Number(opts.parent),
      });
      printJson(data);
    });

  res
    .command('dl <fileId>')
    .description('下载试卷原件（需要学科网 VIP）')
    .action(async (fileId: string) => {
      const client = makeClient(program);
      printJson(await downloadPaper(client, fileId));
    });

  // ---------------- 社区论坛 ----------------
  const forum = program.command('forum').description('社区论坛');

  forum
    .command('hot')
    .description('热门帖子')
    .action(async () => {
      const client = makeClient(program);
      const topics = await hotTopics(client);
      if (isJsonMode(program)) return printJson(topics);
      for (const t of topics) {
        const s = summarizeTopic(t);
        console.log(`${String(s.id).padStart(8)}  ${s.user.padEnd(14)}  ${s.text}`);
      }
    });

  forum
    .command('list')
    .description('帖子流（话题 id 或全站）')
    .option('--hashtag <id>', '话题标签 id（即 scene_item）')
    .option('--scene <n>', '0 话题/全站，1 关注', '0')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { hashtag?: string; scene: string; pageSize: string }) => {
      const client = makeClient(program);
      const topics = await listTopics(client, {
        scene: Number(opts.scene),
        sceneItem: opts.hashtag ? Number(opts.hashtag) : 0,
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(topics);
      for (const t of topics) {
        const s = summarizeTopic(t);
        const c = topicCounts(t);
        const stat = Object.values(c).filter((v) => typeof v === 'number').slice(0, 2).join('/');
        console.log(`${String(s.id).padStart(8)}  ${s.user.padEnd(14)}  ${stat.padStart(6)}  ${s.text}`);
      }
    });

  forum
    .command('detail <topicId>')
    .description('帖子详情（正文 / 图片 / 链接 / 话题 / 互动一次看全）')
    .action(async (topicId: string) => {
      const client = makeClient(program);
      const raw = await topicDetail(client, Number(topicId));
      if (isJsonMode(program)) return printJson(raw);
      const d = summarizeTopicDetail(raw);
      console.log(`#${d.id}  ${d.author}  ${d.createdAt ?? ''}`);
      if (d.hashtags.length) console.log(`话题: ${d.hashtags.map((h) => `#${h}`).join(' ')}`);
      console.log(`\n${d.text}\n`);
      console.log(`图片 ${d.images.length} 张:`);
      for (const u of d.images) console.log(`  ${u}`);
      console.log(`链接 ${d.links.length} 个:`);
      for (const u of d.links) console.log(`  ${u}`);
      console.log(`\n互动: 表情 ${d.moods} / 评论 ${d.comments}${d.views !== undefined ? ` / 浏览 ${d.views}` : ''}`);
    });

  forum
    .command('rm <topicId>')
    .description('删除自己的帖子（不可恢复）')
    .option('-y, --yes', '确认删除')
    .action(async (topicId: string, opts: { yes?: boolean }) => {
      if (!opts.yes) throw new Error('删帖不可恢复，确认加 --yes');
      const client = makeClient(program);
      printJson(await deleteTopic(client, Number(topicId)));
      console.log(`已删除帖子 #${topicId}`);
    });

  forum
    .command('reply <topicId> <content...>')
    .description('在帖子下发评论（已实测）')
    .option('--scene-item <v>', '学段：middle / college / high …', 'middle')
    .action(async (topicId: string, content: string[], opts: { sceneItem: string }) => {
      const client = makeClient(program);
      const data = await replyToTopic(client, {
        topicId: Number(topicId),
        content: content.join(' '),
        sceneItem: opts.sceneItem,
      });
      printJson(data);
      console.log(`已评论 #${topicId}`);
    });

  forum
    .command('post <content...>')
    .description('发主帖（同一接口去掉 f_topic；未端到端实测）')
    .option('--scene-item <v>', '学段：middle / college / high …', 'middle')
    .option('--hashtag <id>', '话题 id（可重复）', collectOption, [])
    .option('--dry-run', '只打印将要发送的 body，不真发')
    .action(async (content: string[], opts: { sceneItem: string; hashtag: string[]; dryRun?: boolean }) => {
      const client = makeClient(program);
      const text = content.join(' ');
      const hashtags = opts.hashtag.map(Number);
      if (opts.dryRun) {
        printJson({
          url: '/api/forum/topic/create/',
          body: { content: text, resource: [], scene: 0, scene_item: opts.sceneItem, extra_data: {}, hash_tag: hashtags },
        });
        return;
      }
      const data = await createTopic(client, { content: text, sceneItem: opts.sceneItem, hashtags });
      printJson(data);
      console.log('已发帖');
    });

  forum
    .command('mood <topicId> [mood]')
    .description('给帖子加表情（默认 234）')
    .option('--del', '取消该表情')
    .action(async (topicId: string, mood: string | undefined, opts: { del?: boolean }) => {
      const client = makeClient(program);
      const data = await setTopicMood(client, {
        topicId: Number(topicId),
        mood: mood ? Number(mood) : undefined,
        action: opts.del ? 'del' : 'add',
      });
      printJson(data);
    });

  forum
    .command('rate <topicId> <score>')
    .description('给帖子评分')
    .action(async (topicId: string, score: string) => {
      const client = makeClient(program);
      printJson(await rateTopic(client, { topicId: Number(topicId), rate: Number(score) }));
    });

  forum
    .command('follow <topicId>')
    .description('收藏帖子（前端叫「收藏帖子」）')
    .option('--off', '取消收藏')
    .action(async (topicId: string, opts: { off?: boolean }) => {
      const client = makeClient(program);
      printJson(await followTopic(client, { topicId: Number(topicId), follow: !opts.off }));
    });

  forum
    .command('follow-tag <hashtagId>')
    .description('关注话题标签')
    .option('--off', '取消关注')
    .action(async (hashtagId: string, opts: { off?: boolean }) => {
      const client = makeClient(program);
      printJson(await followHashtag(client, { hashtagId: Number(hashtagId), follow: !opts.off }));
    });

  forum
    .command('tags')
    .description('热门话题标签')
    .action(async () => {
      const client = makeClient(program);
      const tags = await hotHashtags(client);
      if (isJsonMode(program)) return printJson(tags);
      for (const t of tags) {
        console.log(`${String(t.id).padStart(8)}  ${String(t.hot ?? '-').padStart(5)}  ${t.tag}  ${t.description ?? ''}`);
      }
    });

  forum
    .command('search-tag <word>')
    .description('搜索话题标签')
    .action(async (word: string) => {
      const client = makeClient(program);
      const tags = await searchHashtags(client, word);
      if (isJsonMode(program)) return printJson(tags);
      for (const t of tags) console.log(`${String(t.id).padStart(8)}  ${t.tag}`);
    });

  forum
    .command('articles')
    .description('站内资讯 / 文章')
    .option('-n, --page-size <n>', '每页条数', '10')
    .action(async (opts: { pageSize: string }) => {
      const client = makeClient(program);
      const list = await listArticles(client, { pageSize: Number(opts.pageSize) });
      if (isJsonMode(program)) return printJson(list);
      for (const a of list) {
        console.log(
          `${String(a.publish_time ?? '').slice(0, 10)}  ${String(a.read_count ?? '').padStart(4)}阅  ${a.title}`,
        );
      }
    });

  // ---------------- 消息 ----------------
  const msg = program.command('msg').description('消息 / 通知');

  msg
    .command('list')
    .description('消息列表')
    .option('-p, --page <n>', '页码', '1')
    .option('-n, --page-size <n>', '每页条数', '20')
    .action(async (opts: { page: string; pageSize: string }) => {
      const client = makeClient(program);
      const list = await listMessages(client, {
        page: Number(opts.page),
        pageSize: Number(opts.pageSize),
      });
      if (isJsonMode(program)) return printJson(list);
      for (const m of list) {
        console.log(`${String(m.id).padStart(10)}  ${messageFrom(m).padEnd(14)}  ${messageText(m)}`);
      }
    });

  msg
    .command('count')
    .description('未读数')
    .action(async () => {
      const client = makeClient(program);
      const c = await messageCount(client);
      console.log(`未读合计: ${c.total}`);
      for (const [k, v] of Object.entries(c.counts)) console.log(`  ${k}: ${v}`);
    });

  msg
    .command('notice')
    .description('系统通知')
    .action(async () => {
      const client = makeClient(program);
      printJson(await listNotices(client));
    });

  msg
    .command('read <ids...>')
    .description('把消息标记为已读')
    .action(async (ids: string[]) => {
      const client = makeClient(program);
      printJson(await consumeMessages(client, parseIds(ids)));
    });

  msg
    .command('clean')
    .description('清空消息（不可恢复）')
    .option('-y, --yes', '确认执行')
    .action(async (opts: { yes?: boolean }) => {
      if (!opts.yes) throw new Error('清空消息不可恢复，确认加 --yes');
      const client = makeClient(program);
      printJson(await cleanMessages(client));
    });

  // ---------------- 打印队列 ----------------
  const queue = program.command('queue').description('云打印队列（不带子命令 = 列表）');

  queue.action(async () => {
    const client = makeClient(program);
    const items = await listPrintQueue(client);
    if (isJsonMode(program)) return printJson(items);
    for (const it of items) {
      const f = (it.file ?? {}) as Record<string, unknown>;
      console.log(`${String(it.id).padStart(10)}  ${formatBytes(Number(f.size))}  ${f.name}`);
    }
  });

  queue
    .command('add <fileId>')
    .description('把网盘文件加入打印队列')
    .action(async (fileId: string) => {
      const client = makeClient(program);
      printJson(await addToPrintQueue(client, Number(fileId)));
      console.log(`已加入打印队列：文件 #${fileId}`);
    });

  queue
    .command('rm <queueIds...>')
    .description('从打印队列移除（参数是队列项 id，不是文件 id）')
    .action(async (queueIds: string[]) => {
      const client = makeClient(program);
      printJson(await removeFromPrintQueue(client, parseIds(queueIds)));
      console.log(`已移出 ${queueIds.length} 项`);
    });

  // ---------------- raw 调试 ----------------
  program
    .command('raw <method> <path>')
    .description('直接请求任意 API（自动匹配 release/arelease 并自动签名）')
    .option('--params <k=v>', '查询参数（可重复）', collectOption, [])
    .option('--data <json>', 'JSON 请求体')
    .option('--base <base>', '强制指定 sync 或 async（默认按 /api/async/ 自动选择）')
    .action(async (method: string, apiPath: string, opts: { params: string[]; data?: string; base?: ApiBase }) => {
      const client = makeClient(program);
      const resp = await client.request(method.toUpperCase() as HttpMethod, apiPath, {
        params: parseKvPairs(opts.params),
        body: opts.data ? JSON.parse(opts.data) : undefined,
        base: opts.base,
      });
      console.log(`[${resp.status}] ${resp.url}`);
      if (typeof resp.data === 'string') {
        console.log(resp.data);
      } else {
        printJson(resp.data);
      }
      if (!resp.ok) process.exitCode = 1;
    });

  // ---------------- HTTP Server 模式 ----------------
  program
    .command('serve')
    .description('启动本地 HTTP API Server（将 BidaiClient 能力暴露给脚本/Agent）')
    .option('--host <host>', '监听地址', '127.0.0.1')
    .option('-p, --port <port>', '监听端口', '8787')
    .option('--api-key <key>', '可选服务端鉴权密钥（Bearer 或 X-API-Key）')
    .option('--cors <origin>', '允许的 CORS Origin（如 *）')
    .action(async (opts: { host: string; port: string; apiKey?: string; cors?: string }) => {
      const client = makeClient(program);
      const port = Number(opts.port);
      const server = createBidaiServer(client, {
        host: opts.host,
        port,
        apiKey: opts.apiKey || process.env.BIDAI_SERVER_API_KEY,
        corsOrigin: opts.cors,
      });

      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, opts.host, () => resolve());
      });

      console.log(`Bidai HTTP Server listening on http://${opts.host}:${port}`);
      console.log(`  token : ${maskToken(client.getToken())}`);
      console.log(`  health: http://${opts.host}:${port}/health`);

      const shutdown = () => {
        server.close(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    });

  await program.parseAsync(normalizeNegativeIds(process.argv));
}

/**
 * commander 会把裸的 `-1` 当成短选项，导致 `bidai mv -1 <id>` 报 unknown option。
 * mv / cp 的首个位置参数是目录 id，根目录恰好是 -1，所以在裸负数前补 `--`。
 */
function normalizeNegativeIds(argv: string[]): string[] {
  if (argv[2] !== 'mv' && argv[2] !== 'cp') return argv;
  const out: string[] = [];
  let injected = false;
  for (const arg of argv) {
    if (!injected && /^-\d+$/.test(arg)) {
      out.push('--');
      injected = true;
    }
    out.push(arg);
  }
  return out;
}

main().catch((err) => {
  if (err instanceof BidaiApiError) {
    console.error(`错误：${err.message}`);
    if (err.rawText) console.error(err.rawText.slice(0, 1000));
    process.exit(err.status === 401 ? 2 : 1);
  }
  console.error(`错误：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
