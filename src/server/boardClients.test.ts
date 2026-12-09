import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchBoardPosts, setUpstreamFetch } from './boardClients';

test('Danbooru keeps both search tags when filtering for videos', async (t) => {
  t.after(() => setUpstreamFetch(globalThis.fetch));
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('tags'), 'forest sunrise filetype:mp4,webm');
    return Response.json([
      {
        id: 21,
        tag_string: 'forest sunrise',
        file_ext: 'webm',
        file_url: 'https://cdn.donmai.us/original/ab/cd/abc.webm',
        preview_file_url: 'https://cdn.donmai.us/preview/ab/cd/abc.jpg',
      },
    ]);
  });
  const result = await fetchBoardPosts('danbooru', 'forest sunrise', 1, 'recent', false, undefined, undefined, 'video');
  assert.deepEqual(result.posts.map((post) => post.id), ['21']);
});

test('Gelbooru sends a native video search and separates videos, GIFs, and stills by file type', async (t) => {
  const queries: string[] = [];
  t.after(() => setUpstreamFetch(globalThis.fetch));
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, 'gelbooru.com');
    queries.push(url.searchParams.get('tags') ?? '');
    assert.equal(url.searchParams.get('pid'), '1');
    return Response.json({
      post: [
        { id: 1, tags: 'forest webm', extension: 'webm' },
        { id: 2, tags: 'forest animated_gif video', extension: 'gif' },
        { id: 3, tags: 'forest gif webm', extension: 'jpg' },
      ].map(({ id, tags, extension }) => ({
        id,
        tags,
        file_url: `https://img3.gelbooru.com/images/ab/cd/${id}.${extension}`,
        preview_url: `https://img3.gelbooru.com/thumbnails/ab/cd/thumbnail_${id}.jpg`,
      })),
    });
  });

  for (const [media, expectedIds] of [
    ['video', ['1']],
    ['gif', ['2']],
    ['image', ['3']],
    ['all', ['1', '2', '3']],
  ] as const) {
    const result = await fetchBoardPosts('gelbooru', 'forest', 2, 'recent', false, undefined, undefined, media);
    assert.deepEqual(result.posts.map((post) => post.id), expectedIds);
  }
  assert.equal(queries[0], 'forest {video ~ webm ~ mp4}');
  assert.equal(queries[1], 'forest {animated_gif ~ gif}');
});

test('Rule34Video verifies every required and excluded tag against the video details', async (t) => {
  t.after(() => setUpstreamFetch(globalThis.fetch));
  const names = ['forest', 'snow', 'lake', 'mountains', 'sunset', 'fog', 'night'];
  const detailTags = [names.slice(0, 6), names, [...names, 'city']];
  let detailCalls = 0;
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/tags_json.php') {
      const name = url.searchParams.get('q') ?? '';
      return Response.json([{ id: names.indexOf(name) + 1, title: name }]);
    }
    if (url.pathname.endsWith('_json.php')) return Response.json([]);
    if (url.pathname === '/search/') {
      assert.equal(url.searchParams.get('tag_ids'), 'all,1,2,3,4,5,6,7');
      return new Response(detailTags.map((_, index) => {
        const id = 100 + index;
        return `<div data-video-card-id="${id}">
          <a href="https://rule34video.com/video/${id}/sample/">
            <img data-original="https://rule34video.com/contents/videos_screenshots/0/${id}/336x189/1.jpg">
          </a>
        </div>`;
      }).join(''));
    }
    const id = Number(url.pathname.split('/')[2]);
    detailCalls++;
    return new Response(`<div id="tab_video_info">
      <div class="vp-group__title">Tags</div>
      ${detailTags[id - 100].map((tag) => `<a href="/tags/${tag}/">${tag}</a>`).join('')}
    </div>`);
  });

  const query = `${names.join(' ')} -city`;
  for (const media of ['video', 'all'] as const) {
    const result = await fetchBoardPosts('rule34video', query, 1, 'recent', false, undefined, undefined, media);
    assert.deepEqual(result.posts.map((post) => post.id), ['101']);
    assert.equal(result.posts[0].tagsLoaded, true);
    assert.equal(result.hasMore, true);
  }
  assert.equal(detailCalls, 3);
});

test('Rule34Video tag verification stops once 24 matching posts are collected', async (t) => {
  t.after(() => setUpstreamFetch(globalThis.fetch));
  let detailCalls = 0;
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/tags_json.php') {
      return Response.json([{ id: 42, title: 'ocean' }]);
    }
    if (url.pathname.endsWith('_json.php')) return Response.json([]);
    if (url.pathname === '/search/') {
      return new Response(
        Array.from({ length: 48 }, (_, index) => {
          const id = 500 + index;
          return `<div data-video-card-id="${id}">
            <a href="https://rule34video.com/video/${id}/clip/">
              <img data-original="https://rule34video.com/contents/videos_screenshots/0/${id}/336x189/1.jpg">
            </a>
          </div>`;
        }).join('')
      );
    }
    detailCalls++;
    return new Response(`<div id="tab_video_info">
      <div class="vp-group__title">Tags</div>
      <a href="/tags/ocean/">ocean</a>
    </div>`);
  });

  const result = await fetchBoardPosts('rule34video', 'ocean', 1, 'recent', false, undefined, undefined, 'video');
  assert.equal(result.posts.length, 24);
  assert.ok(detailCalls <= 32, `expected early stop near 24 matches, got ${detailCalls} detail fetches`);
});

test('fetchBoardPosts honors AbortSignal and cancels upstream requests', async (t) => {
  t.after(() => setUpstreamFetch(globalThis.fetch));
  let sawAbort = false;
  setUpstreamFetch(async (_input, init) => {
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        sawAbort = true;
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  });

  const controller = new AbortController();
  const promise = fetchBoardPosts('danbooru', 'abort_test_tag', 1, 'recent', false, undefined, undefined, 'all', controller.signal);
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(promise, (err: Error) => err.name === 'AbortError');
  assert.equal(sawAbort, true);
});
