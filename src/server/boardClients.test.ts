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
  assert.equal(queries[0], 'forest { video ~ webm ~ mp4 }');
  assert.equal(queries[1], 'forest { animated_gif ~ gif }');
});

test('Rule34.xxx video and gif filters avoid destructive tag negations and merge animated_gif', async (t) => {
  const queries: string[] = [];
  t.after(() => setUpstreamFetch(globalThis.fetch));
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.rule34.xxx') {
      return Response.json([]);
    }
    const tags = url.searchParams.get('tags') ?? '';
    queries.push(tags);
    if (tags.includes('animated_gif')) {
      return Response.json([
        {
          id: 202,
          tags: 'forest animated_gif video',
          file_url: 'https://api-cdn.rule34.xxx/images/1/202.gif',
          preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_202.jpg',
        },
      ]);
    }
    if (tags.includes('gif')) {
      return Response.json([
        {
          id: 201,
          tags: 'forest gif mp4',
          file_url: 'https://api-cdn.rule34.xxx/images/1/201.gif',
          preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_201.jpg',
        },
      ]);
    }
    return Response.json([
      {
        id: 101,
        tags: 'forest video gif',
        file_url: 'https://api-cdn-mp4.rule34.xxx/images/1/101.mp4',
        preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_101.jpg',
      },
      {
        id: 102,
        tags: 'forest video gif',
        file_url: 'https://api-cdn.rule34.xxx/images/1/102.gif',
        preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_102.jpg',
      },
    ]);
  });

  const auth = { rule34: { userId: '123', apiKey: 'abc' } };
  const videoRes = await fetchBoardPosts('rule34', 'forest', 1, 'recent', false, auth, undefined, 'video');
  assert.deepEqual(videoRes.posts.map((p) => p.id), ['101']);
  assert.equal(queries[0], 'forest video');

  const gifRes = await fetchBoardPosts('rule34', 'forest', 1, 'recent', false, auth, undefined, 'gif');
  assert.deepEqual(gifRes.posts.map((p) => p.id), ['202', '201']);
  assert.equal(queries[1], 'forest gif');
  assert.equal(queries[2], 'forest animated_gif');
});

test('TBIB video and gif filters avoid destructive tag negations and merge secondary tags', async (t) => {
  const queries: string[] = [];
  t.after(() => setUpstreamFetch(globalThis.fetch));
  setUpstreamFetch(async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== 'tbib.org') {
      return Response.json([]);
    }
    const tags = url.searchParams.get('tags') ?? '';
    queries.push(tags);
    if (tags.includes('webm')) {
      return new Response(
        `<posts count="1"><post id="302" tags="forest webm" file_url="https://tbib.org/images/1/302.webm" preview_url="https://tbib.org/thumbnails/1/302.jpg" /></posts>`
      );
    }
    if (tags.includes('video')) {
      return new Response(
        `<posts count="1"><post id="301" tags="forest video animated_gif" file_url="https://tbib.org/images/1/301.mp4" preview_url="https://tbib.org/thumbnails/1/301.jpg" /></posts>`
      );
    }
    if (tags.includes('animated_gif')) {
      return new Response(
        `<posts count="1"><post id="401" tags="forest animated_gif video" file_url="https://tbib.org/images/1/401.gif" preview_url="https://tbib.org/thumbnails/1/401.jpg" /></posts>`
      );
    }
    return new Response(
      `<posts count="1"><post id="402" tags="forest gif" file_url="https://tbib.org/images/1/402.gif" preview_url="https://tbib.org/thumbnails/1/402.jpg" /></posts>`
    );
  });

  const videoRes = await fetchBoardPosts('tbib', 'forest', 1, 'recent', false, undefined, undefined, 'video');
  assert.deepEqual(videoRes.posts.map((p) => p.id), ['302', '301']);
  assert.equal(queries[0], 'forest video');
  assert.equal(queries[1], 'forest webm');

  const gifRes = await fetchBoardPosts('tbib', 'forest', 1, 'recent', false, undefined, undefined, 'gif');
  assert.deepEqual(gifRes.posts.map((p) => p.id), ['402', '401']);
  assert.equal(queries[2], 'forest animated_gif');
  assert.equal(queries[3], 'forest gif');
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
