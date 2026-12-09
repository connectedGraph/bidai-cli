import assert from 'node:assert/strict';
import test from 'node:test';
import { BidaiClient } from '../src/client.js';
import {
  deleteTopic,
  followHashtag,
  followTopic,
  hotHashtags,
  listTopics,
  replyToTopic,
  searchHashtags,
  setTopicMood,
  summarizeTopicDetail,
  topicDetail,
} from '../src/forum.js';
import { messageCount, consumeMessages } from '../src/message.js';
import { addToPrintQueue, importShareFiles, removeFromPrintQueue, shareFiles } from '../src/pan-extras.js';
import { previewPaper, savePaperToPan, searchBooks, searchPapers } from '../src/xkw.js';

interface Call {
  url: URL;
  body?: unknown;
}

function makeClient(handler: (url: URL) => unknown): { client: BidaiClient; calls: Call[] } {
  const calls: Call[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(handler(url)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { client: new BidaiClient({ token: 't', fetchImpl: fakeFetch }), calls };
}

test('xkw searchPapers sends keyword/page/page_size and parses page meta', async () => {
  const { client, calls } = makeClient(() => ({
    code: 'SUCCESS',
    data: {
      page_index: 2,
      page_size: 10,
      total_size: 500,
      total_page: 50,
      items: [{ id: 'abc', title: '数学卷', question_count: 18 }],
    },
  }));
  const page = await searchPapers(client, { keyword: '数学', page: 2, pageSize: 10 });
  assert.equal(calls[0].url.pathname, '/release/api/cloud/xkw/search/');
  assert.equal(calls[0].url.searchParams.get('keyword'), '数学');
  assert.equal(calls[0].url.searchParams.get('page'), '2');
  assert.equal(page.total, 500);
  assert.equal(page.totalPages, 50);
  assert.equal(page.items[0].title, '数学卷');
});

test('xkw searchBooks parses list/totalCount and previewPaper returns urls', async () => {
  const { client } = makeClient((url) =>
    url.pathname.includes('books')
      ? { code: 'SUCCESS', data: { totalCount: 20034, totalPages: 2004, list: [{ book_id: 'b1', book_title: '教辅' }] } }
      : { code: 'SUCCESS', data: { urls: ['https://x/1.jpg'] } },
  );
  const books = await searchBooks(client, { keyword: '数学' });
  assert.equal(books.total, 20034);
  assert.equal(books.items[0].book_id, 'b1');
  const urls = await previewPaper(client, 'file-1');
  assert.deepEqual(urls, ['https://x/1.jpg']);
});

test('xkw savePaperToPan posts flat body (server rejects nested data)', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await savePaperToPan(client, { fileId: 'f1', fileExtension: 'pdf' });
  assert.deepEqual(calls[0].body, { file_id: 'f1', file_extension: 'pdf' });
});

test('forum uses scene/scene_item and topic as query names', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS', topics: [{ id: 1 }] }));
  await listTopics(client, { scene: 0, sceneItem: 101, pageSize: 5 });
  assert.equal(calls[0].url.searchParams.get('scene'), '0');
  assert.equal(calls[0].url.searchParams.get('scene_item'), '101');
  assert.equal(calls[0].url.searchParams.get('page_size'), '5');

  await topicDetail(client, 9080373);
  assert.equal(calls[1].url.searchParams.get('topic'), '9080373');

  await searchHashtags(client, '高考');
  assert.equal(calls[2].url.searchParams.get('word'), '高考');
});

test('forum hotHashtags unwraps data array', async () => {
  const { client } = makeClient(() => ({
    code: 'SUCCESS',
    data: [{ id: 101, tag: '资料分享', hot: 147 }],
  }));
  const tags = await hotHashtags(client);
  assert.equal(tags[0].tag, '资料分享');
});

test('message count parses total/counts and read posts message_id array', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS', data: 3, counts: { like: 3 } }));
  const c = await messageCount(client);
  assert.equal(c.total, 3);
  assert.deepEqual(c.counts, { like: 3 });

  await consumeMessages(client, [32722423]);
  assert.deepEqual(calls[1].body, { message_id: [32722423] });
});

test('shareFiles resolves root via share_file_id (parent_id=-1 is invalid)', async () => {
  const { client, calls } = makeClient((url) =>
    url.pathname.includes('/share/info/')
      ? { code: 'SUCCESS', data: { id: 6394, share_file_id: 344012497 } }
      : { code: 'SUCCESS', data: [{ id: 1, name: 'a.pdf', file_type: 0 }] },
  );
  const res = await shareFiles(client, { shareId: 6394 });
  assert.equal(calls[0].url.searchParams.get('share_id'), '6394');
  assert.equal(calls[1].url.searchParams.get('parent_id'), '344012497');
  assert.equal(res.parentId, 344012497);
  assert.equal(res.items[0].name, 'a.pdf');
});

test('importShareFiles sends flat share_id/target_parent_id/file_id_list', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS', data: null }));
  await importShareFiles(client, { shareId: 6394, fileIds: [2326535363] });
  assert.deepEqual(calls[0].body, {
    share_id: 6394,
    target_parent_id: -1,
    file_id_list: [2326535363],
  });
});

test('replyToTopic posts f_topic + scene_item body captured from the web client', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await replyToTopic(client, { topicId: 9083149, content: '四点起，这么厉害，我都还没睡' });
  assert.deepEqual(calls[0].body, {
    f_topic: 9083149,
    content: '四点起，这么厉害，我都还没睡',
    resource: [],
    scene: 0,
    scene_item: 'middle',
    extra_data: {},
  });
});

test('setTopicMood uses topic/mood with add|del', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await setTopicMood(client, { topicId: 1, mood: 234, action: 'del' });
  assert.deepEqual(calls[0].body, { topic: 1, mood: 234, action: 'del' });
});

test('forum follow / follow-tag use flat option=follow|unfollow', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await followTopic(client, { topicId: 9083163 });
  await followTopic(client, { topicId: 9083163, follow: false });
  await followHashtag(client, { hashtagId: 62 });
  await followHashtag(client, { hashtagId: 62, follow: false });
  assert.deepEqual(calls[0].body, { topic_id: 9083163, option: 'follow' });
  assert.deepEqual(calls[1].body, { topic_id: 9083163, option: 'unfollow' });
  assert.deepEqual(calls[2].body, { hashtag_id: 62, option: 'follow' });
  assert.deepEqual(calls[3].body, { hashtag_id: 62, option: 'unfollow' });
});

test('print queue add takes single file_id, remove takes queue_id_list', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await addToPrintQueue(client, 489726534);
  await removeFromPrintQueue(client, [23973494]);
  assert.deepEqual(calls[0].body, { file_id: 489726534 });
  assert.deepEqual(calls[1].body, { queue_id_list: [23973494] });
});

test('deleteTopic posts flat { topic }', async () => {
  const { client, calls } = makeClient(() => ({ code: 'SUCCESS' }));
  await deleteTopic(client, 9083163);
  assert.deepEqual(calls[0].body, { topic: 9083163 });
});

test('summarizeTopicDetail extracts text / images / links / hashtags', () => {
  const d = summarizeTopicDetail({
    code: 'SUCCESS',
    topics: {
      id: 1,
      user: { username: '绿荷相依' },
      content: '正文',
      resource: ['https://img/1.jpg'],
      extra_data: { drive: [{ url: 'https://pan/x' }] },
      hash_tag: [{ tag: '我爱学习' }],
      comments: [{}, {}],
      mood: { stats: { '234': 3 } },
      view_count: 50,
      created_at: '2026-11-29T03:48:38+08:00',
    },
  });
  assert.equal(d.author, '绿荷相依');
  assert.deepEqual(d.images, ['https://img/1.jpg']);
  assert.deepEqual(d.links, ['https://pan/x']);
  assert.deepEqual(d.hashtags, ['我爱学习']);
  assert.equal(d.comments, 2);
  assert.equal(d.moods, 3);
});
