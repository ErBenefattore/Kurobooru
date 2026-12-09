import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardPost, HistoryEntry, TagSubscription } from '../types/post';
import {
  deduplicateFavourites,
  deduplicatePosts,
  extractPostMd5,
  findDuplicateFavouriteGroups,
} from './dedup';
import {
  filterFavourites,
  getCollectionFavourites,
  MAX_FAVOURITES,
  type FavouritePost,
} from './favourites';
import { buildForYouProfile, rankPostsForYou } from './forYou';
import { mixBoardPostsOrganic } from './tagQuery';
import {
  buildBackupPayload,
  buildOfflineVaultPosts,
  createCollection,
  formatBytes,
  parseBackupPayload,
  recordDownloadedPost,
  recordHistoryEntry,
  removeDownloadedPostEntry,
  removeHistoryEntry,
} from './userData';
import {
  cleanDanbooruWikiText,
  extractMd5Hash,
  parseDanbooruPostsJson,
  parseGelbooruJson,
  parseRule34XxxJson,
  parseTbibXml,
} from '../server/urlSafety';
import {
  checkPostLinks,
  fetchBoardPosts,
  fetchPoolPosts,
  fetchPostFamily,
  fetchTagWiki,
  setUpstreamFetch,
} from '../server/boardClients';
import { filterPostsByIncludedTags, parseTagQuery } from './tagQuery';

function makePost(overrides: Partial<BoardPost> & { uid: string; id: string; source: BoardPost['source'] }): BoardPost {
  return {
    mediaType: 'image',
    title: `Post ${overrides.id}`,
    author: null,
    tags: [],
    previewUrl: `/api/image?source=${overrides.source}&url=https://example.com/${overrides.id}.jpg`,
    fullUrl: `/api/image?source=${overrides.source}&url=https://example.com/${overrides.id}.jpg`,
    thumbUrl: `/api/image?source=${overrides.source}&url=https://example.com/t_${overrides.id}.jpg`,
    videoUrl: null,
    postUrl: `https://example.com/post/${overrides.id}`,
    width: 1000,
    height: 1500,
    score: 50,
    rating: 'safe',
    ...overrides,
  };
}

test('extractMd5Hash and extractPostMd5 find MD5 from field or proxied URL', () => {
  const md5 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  assert.equal(extractMd5Hash(md5.toUpperCase()), md5);
  assert.equal(
    extractMd5Hash(`https://img3.gelbooru.com/images/a1/b2/${md5}.png`),
    md5
  );
  assert.equal(extractMd5Hash('not-a-hash', 'https://example.com/abc.jpg'), null);

  const post = makePost({
    uid: 'gelbooru:10',
    id: '10',
    source: 'gelbooru',
    fullUrl: `/api/image?source=gelbooru&url=${encodeURIComponent(`https://img3.gelbooru.com/images/a1/b2/${md5}.jpg`)}`,
  });
  assert.equal(extractPostMd5(post), md5);
});

test('deduplicatePosts collapses cross-board duplicates, prefers higher resolution, and attaches mirrors', () => {
  const sharedMd5 = '0123456789abcdef0123456789abcdef';
  const lowResGel = makePost({
    uid: 'gelbooru:111',
    id: '111',
    source: 'gelbooru',
    md5: sharedMd5,
    width: 800,
    height: 1000,
    tags: ['sunset', 'extra_gel_tag'],
    postUrl: 'https://gelbooru.com/index.php?page=post&s=view&id=111',
  });
  const highResDan = makePost({
    uid: 'danbooru:222',
    id: '222',
    source: 'danbooru',
    md5: sharedMd5,
    width: 2400,
    height: 3000,
    author: 'cool_artist',
    tags: ['sunset', 'dan_tag'],
    postUrl: 'https://danbooru.donmai.us/posts/222',
  });
  const uniqueNoMd5A = makePost({
    uid: 'rule34video:1',
    id: '1',
    source: 'rule34video',
    md5: null,
  });
  const uniqueNoMd5B = makePost({
    uid: 'rule34video:2',
    id: '2',
    source: 'rule34video',
    md5: null,
  });

  const out = deduplicatePosts([lowResGel, uniqueNoMd5A, highResDan, uniqueNoMd5B]);
  assert.equal(out.length, 3);
  assert.equal(out[0].uid, 'danbooru:222');
  assert.equal(out[0].author, 'cool_artist');
  assert.ok(out[0].tags.includes('extra_gel_tag'));
  assert.equal(out[0].mirrors?.length, 1);
  assert.equal(out[0].mirrors?.[0].source, 'gelbooru');
  assert.equal(out[1].uid, 'rule34video:1');
  assert.equal(out[2].uid, 'rule34video:2');
});

test('deduplicateFavourites merges collections from removed duplicate into best-quality kept post', () => {
  const md5 = 'fedcba9876543210fedcba9876543210';
  const favA: FavouritePost = {
    ...makePost({ uid: 'rule34:1', id: '1', source: 'rule34', md5, width: 900, height: 900 }),
    favouritedAt: 100,
    collectionIds: ['col_1'],
  };
  const favB: FavouritePost = {
    ...makePost({ uid: 'danbooru:2', id: '2', source: 'danbooru', md5, width: 2000, height: 2000 }),
    favouritedAt: 200,
    collectionIds: ['col_2'],
  };
  const favC: FavouritePost = {
    ...makePost({ uid: 'tbib:3', id: '3', source: 'tbib', md5: '11111111111111111111111111111111' }),
    favouritedAt: 150,
  };

  const groups = findDuplicateFavouriteGroups([favA, favB, favC]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kept.uid, 'danbooru:2');

  const { cleaned, removedCount } = deduplicateFavourites([favA, favB, favC]);
  assert.equal(removedCount, 1);
  assert.equal(cleaned.length, 2);
  const kept = cleaned.find((f) => f.uid === 'danbooru:2')!;
  assert.deepEqual(new Set(kept.collectionIds), new Set(['col_1', 'col_2']));
});

test('MAX_FAVOURITES is substantially raised above legacy 500 cap', () => {
  assert.ok(MAX_FAVOURITES >= 10000);
});

test('Smart Collections dynamically match tags, exclusions, media types, score, and board scope', () => {
  const cols = createCollection([], 'HD Loops', 'animated -sketch score:>=50', 'danbooru');
  assert.equal(cols.length, 1);
  assert.equal(cols[0].smartQuery, 'animated -sketch score:>=50');
  assert.equal(cols[0].smartSource, 'danbooru');

  const favs: FavouritePost[] = [
    {
      ...makePost({
        uid: 'danbooru:1',
        id: '1',
        source: 'danbooru',
        mediaType: 'video',
        tags: ['animated', 'cyberpunk'],
        score: 80,
      }),
      favouritedAt: 1,
    },
    {
      ...makePost({
        uid: 'danbooru:2',
        id: '2',
        source: 'danbooru',
        mediaType: 'video',
        tags: ['animated', 'sketch'],
        score: 95,
      }),
      favouritedAt: 2,
    },
    {
      ...makePost({
        uid: 'gelbooru:3',
        id: '3',
        source: 'gelbooru',
        mediaType: 'video',
        tags: ['animated'],
        score: 99,
      }),
      favouritedAt: 3,
    },
    {
      ...makePost({
        uid: 'danbooru:4',
        id: '4',
        source: 'danbooru',
        mediaType: 'video',
        tags: ['animated'],
        score: 20,
      }),
      favouritedAt: 4,
    },
  ];

  const matched = getCollectionFavourites(favs, cols[0]);
  assert.deepEqual(
    matched.map((p) => p.uid),
    ['danbooru:1']
  );

  const viaFilter = filterFavourites(favs, 'all', 'cyberpunk', cols[0]);
  assert.deepEqual(
    viaFilter.map((p) => p.uid),
    ['danbooru:1']
  );
});

test('Local For You engine builds weighted affinities, filters boilerplate/blacklist, and caps artist flooding', () => {
  const favs: FavouritePost[] = [
    {
      ...makePost({
        uid: 'danbooru:10',
        id: '10',
        source: 'danbooru',
        author: 'sakimichan',
        tags: ['1girl', 'highres', 'cyberpunk_city', 'neon_rain'],
        categorizedTags: {
          artists: ['sakimichan'],
          copyrights: ['original'],
          characters: ['cyber_heroine'],
          general: ['1girl', 'cyberpunk_city', 'neon_rain'],
          meta: ['highres'],
        },
      }),
      favouritedAt: 1000,
    },
  ];
  const subs: TagSubscription[] = [{ id: 's1', tag: 'wlop', createdAt: 900 }];
  const hist: HistoryEntry[] = [];

  const profile = buildForYouProfile(favs, subs, hist, new Set(['neon_rain']), 0);
  assert.ok(!profile.topTags.some((t) => t.tag === '1girl' || t.tag === 'highres'));
  assert.ok(!profile.topTags.some((t) => t.tag === 'neon_rain'));
  assert.ok(profile.seedQueries.length >= 2);
  assert.ok(profile.topTags.some((t) => t.tag === 'wlop' || t.tag === 'sakimichan'));

  // Test artist diversity cap (max 2 per artist in primary wave)
  const candidates: BoardPost[] = [
    makePost({ uid: 'danbooru:a1', id: 'a1', source: 'danbooru', author: 'sakimichan', tags: ['cyberpunk_city'] }),
    makePost({ uid: 'danbooru:a2', id: 'a2', source: 'danbooru', author: 'sakimichan', tags: ['cyberpunk_city'] }),
    makePost({ uid: 'danbooru:a3', id: 'a3', source: 'danbooru', author: 'sakimichan', tags: ['cyberpunk_city'] }),
    makePost({ uid: 'danbooru:b1', id: 'b1', source: 'danbooru', author: 'wlop', tags: ['cyberpunk_city'] }),
  ];
  const ranked = rankPostsForYou(candidates, profile);
  assert.equal(ranked.length, 4);
  // Third sakimichan post should be pushed after wlop due to soft diversity cap
  const wlopIdx = ranked.findIndex((p) => p.uid === 'danbooru:b1');
  const thirdSakiIdx = ranked.findIndex((p) => p.uid === 'danbooru:a3');
  assert.ok(wlopIdx < thirdSakiIdx);
});

test('Browsing history records unique entries most-recent-first and round-trips through backup payload', () => {
  const p1 = makePost({ uid: 'danbooru:1', id: '1', source: 'danbooru' });
  const p2 = makePost({ uid: 'danbooru:2', id: '2', source: 'danbooru' });
  let hist = recordHistoryEntry([], p1, 100);
  hist = recordHistoryEntry(hist, p2, 200);
  hist = recordHistoryEntry(hist, p1, 300);

  assert.equal(hist.length, 2);
  assert.equal(hist[0].post.uid, 'danbooru:1');
  assert.equal(hist[0].viewedAt, 300);

  const payload = buildBackupPayload({
    settings: {} as never,
    favourites: [],
    collections: [],
    savedSearches: [],
    recentSearches: [],
    subscriptions: [],
    history: hist,
  });
  const parsed = parseBackupPayload(JSON.stringify(payload));
  assert.equal(parsed?.history?.length, 2);
  assert.equal(removeHistoryEntry(hist, 'danbooru:1').length, 1);
});

test('cleanDanbooruWikiText strips DText markup cleanly', () => {
  const raw = `h4. Description
A [[blue_sky|bright blue sky]] above "mountain peaks":[https://example.com] with [b]fluffy clouds[/b].
[expand=Examples]thumb #12345[/expand]
h4. See also
* [[clouds]]`;
  const clean = cleanDanbooruWikiText(raw);
  assert.ok(clean.includes('bright blue sky'));
  assert.ok(clean.includes('mountain peaks'));
  assert.ok(clean.includes('fluffy clouds'));
  assert.ok(!clean.includes('[['));
  assert.ok(!clean.includes('[b]'));
  assert.ok(!clean.includes('thumb #12345'));
  assert.ok(!clean.includes('See also'));
});

test('Booru parsers extract md5, parentId, and hasChildren across Danbooru, Gelbooru, Rule34, and TBIB', () => {
  const md5 = 'abcdef0123456789abcdef0123456789';
  const dan = parseDanbooruPostsJson([
    {
      id: 500,
      md5,
      parent_id: 499,
      has_children: true,
      pool_string: 'pool:77 pool:88',
      file_url: `https://cdn.donmai.us/original/ab/cd/${md5}.jpg`,
      large_file_url: `https://cdn.donmai.us/sample/ab/cd/sample-${md5}.jpg`,
      preview_file_url: `https://cdn.donmai.us/180x180/ab/cd/${md5}.jpg`,
      tag_string: '1girl',
      rating: 'g',
      image_width: 1200,
      image_height: 1600,
    },
  ]);
  assert.equal(dan[0].md5, md5);
  assert.equal(dan[0].parentId, '499');
  assert.equal(dan[0].hasChildren, true);
  assert.deepEqual(dan[0].poolIds, ['77', '88']);

  const r34 = parseRule34XxxJson([
    {
      id: 600,
      hash: md5,
      parent_id: 599,
      has_children: 'true',
      file_url: `https://api-cdn.rule34.xxx/images/1/2/${md5}.jpg`,
      sample_url: `https://api-cdn.rule34.xxx/samples/1/2/sample_${md5}.jpg`,
      preview_url: `https://api-cdn.rule34.xxx/thumbnails/1/2/thumbnail_${md5}.jpg`,
      tags: '1girl',
      rating: 'safe',
    },
  ]);
  assert.equal(r34[0].md5, md5);
  assert.equal(r34[0].parentId, '599');
  assert.equal(r34[0].hasChildren, true);

  const gel = parseGelbooruJson({
    post: [
      {
        id: 700,
        md5,
        parent_id: 699,
        has_children: true,
        file_url: `https://img3.gelbooru.com/images/1/2/${md5}.jpg`,
        sample_url: `https://img3.gelbooru.com/samples/1/2/sample_${md5}.jpg`,
        preview_url: `https://img3.gelbooru.com/thumbnails/1/2/thumbnail_${md5}.jpg`,
        tags: '1girl',
        rating: 'general',
      },
    ],
  });
  assert.equal(gel[0].md5, md5);
  assert.equal(gel[0].parentId, '699');

  const tbib = parseTbibXml(
    `<posts><post id="800" md5="${md5}" parent_id="799" has_children="true" file_url="https://tbib.org/images/1/${md5}.jpg" sample_url="https://tbib.org/samples/1/sample_${md5}.jpg" preview_url="https://tbib.org/thumbnails/1/thumbnail_${md5}.jpg" tags="1girl" rating="s" /></posts>`
  );
  assert.equal(tbib[0].md5, md5);
  assert.equal(tbib[0].parentId, '799');
  assert.equal(tbib[0].hasChildren, true);
});

test('parent:/pool: queries on unsupported boards return empty, and fetchPostFamily strictly scopes to one board & family', async () => {
  const md5A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const md5B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const md5C = 'cccccccccccccccccccccccccccccccc';

  setUpstreamFetch(async (input) => {
    const url = String(input);
    if (url.includes('danbooru.donmai.us/posts.json')) {
      return new Response(
        JSON.stringify([
          {
            id: 1000,
            md5: md5A,
            parent_id: null,
            has_children: true,
            file_url: `https://cdn.donmai.us/original/aa/aa/${md5A}.jpg`,
            large_file_url: `https://cdn.donmai.us/sample/aa/aa/${md5A}.jpg`,
            preview_file_url: `https://cdn.donmai.us/180x180/aa/aa/${md5A}.jpg`,
            tag_string: 'comic',
            rating: 'g',
          },
          {
            id: 1001,
            md5: md5B,
            parent_id: 1000,
            has_children: false,
            file_url: `https://cdn.donmai.us/original/bb/bb/${md5B}.jpg`,
            large_file_url: `https://cdn.donmai.us/sample/bb/bb/${md5B}.jpg`,
            preview_file_url: `https://cdn.donmai.us/180x180/bb/bb/${md5B}.jpg`,
            tag_string: 'comic',
            rating: 'g',
          },
          // Unrelated post that should be filtered out by strict family check
          {
            id: 9999,
            md5: md5C,
            parent_id: 8888,
            has_children: false,
            file_url: `https://cdn.donmai.us/original/cc/cc/${md5C}.jpg`,
            large_file_url: `https://cdn.donmai.us/sample/cc/cc/${md5C}.jpg`,
            preview_file_url: `https://cdn.donmai.us/180x180/cc/cc/${md5C}.jpg`,
            tag_string: 'unrelated',
            rating: 'g',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('danbooru.donmai.us/wiki_pages.json')) {
      return new Response(
        JSON.stringify([
          {
            title: 'cyberpunk',
            body: 'A [[sci-fi]] subgenre featuring [b]neon lights[/b].',
            other_names: ['サイバーパンク'],
            is_deleted: false,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('danbooru.donmai.us/pools/42.json')) {
      return new Response(
        JSON.stringify({
          id: 42,
          name: 'My_Test_Comic',
          description: 'A [b]short[/b] comic.',
          post_ids: [1001, 1000],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('danbooru.donmai.us/posts/404.json')) {
      return new Response('Not Found', { status: 404 });
    }
    if (url.includes('danbooru.donmai.us/posts/200.json')) {
      return new Response(JSON.stringify({ id: 200, is_deleted: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('danbooru.donmai.us/posts/410.json')) {
      return new Response(JSON.stringify({ id: 410, is_deleted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('[]', { status: 200 });
  });

  try {
    // Unsupported boards return empty on parent:/pool:
    const pahealParent = await fetchBoardPosts('paheal', 'parent:1000', 1);
    assert.equal(pahealParent.posts.length, 0);
    const r34vPool = await fetchBoardPosts('rule34video', 'pool:42', 1);
    assert.equal(r34vPool.posts.length, 0);

    // fetchPostFamily returns parent first, then child, and rejects unrelated 9999
    const fam = await fetchPostFamily('danbooru', '1001', '1000');
    assert.equal(fam.rootId, '1000');
    assert.deepEqual(
      fam.posts.map((p) => p.id),
      ['1000', '1001']
    );

    // fetchPoolPosts respects Danbooru pool post_ids order (1001 before 1000!)
    const pool = await fetchPoolPosts('danbooru', '42');
    assert.equal(pool.name, 'My Test Comic');
    assert.equal(pool.description, 'A short comic.');
    assert.deepEqual(
      pool.posts.map((p) => p.id),
      ['1001', '1000', '9999']
    );

    // fetchTagWiki returns cleaned summary + otherNames
    const wiki = await fetchTagWiki('cyberpunk');
    assert.equal(wiki.found, true);
    assert.ok(wiki.summary.includes('sci-fi'));
    assert.ok(wiki.summary.includes('neon lights'));
    assert.deepEqual(wiki.otherNames, ['サイバーパンク']);

    // checkPostLinks distinguishes alive, 404 dead, and is_deleted dead
    const checks = await checkPostLinks([
      { uid: 'danbooru:200', source: 'danbooru', id: '200', postUrl: 'https://danbooru.donmai.us/posts/200' },
      { uid: 'danbooru:404', source: 'danbooru', id: '404', postUrl: 'https://danbooru.donmai.us/posts/404' },
      { uid: 'danbooru:410', source: 'danbooru', id: '410', postUrl: 'https://danbooru.donmai.us/posts/410' },
    ]);
    assert.equal(checks.find((c) => c.uid === 'danbooru:200')?.status, 'alive');
    assert.equal(checks.find((c) => c.uid === 'danbooru:404')?.status, 'dead');
    assert.equal(checks.find((c) => c.uid === 'danbooru:410')?.status, 'dead');
  } finally {
    setUpstreamFetch((input, init) => globalThis.fetch(input, init));
  }
});

test('filterPostsByIncludedTags drops posts missing searched tags while keeping metatags and wildcards', () => {
  const posts: BoardPost[] = [
    makePost({ uid: 'gelbooru:1', id: '1', source: 'gelbooru', tags: ['blue_hair', 'cyberpunk'] }),
    makePost({ uid: 'gelbooru:2', id: '2', source: 'gelbooru', tags: ['red_hair', 'fantasy'] }),
    makePost({ uid: 'gelbooru:3', id: '3', source: 'gelbooru', tags: ['blue_hair', 'cyberpunk_city'] }),
  ];

  const exact = filterPostsByIncludedTags(posts, parseTagQuery('blue_hair cyberpunk rating:safe'));
  assert.deepEqual(exact.map((p) => p.uid), ['gelbooru:1']);

  const wildcard = filterPostsByIncludedTags(posts, parseTagQuery('blue_hair cyber*'));
  assert.deepEqual(wildcard.map((p) => p.uid), ['gelbooru:1', 'gelbooru:3']);
});

test('fetchPostFamily resolves Gelbooru parent via native id param and walks grandparent chains', async () => {
  const md5 = 'dddddddddddddddddddddddddddddddd';
  setUpstreamFetch(async (input) => {
    const url = String(input);
    if (url.includes('gelbooru.com') && url.includes('id=100')) {
      return new Response(
        JSON.stringify({
          post: [
            {
              id: 100,
              md5,
              parent_id: 0,
              has_children: 1,
              file_url: `https://img3.gelbooru.com/images/1/2/${md5}.jpg`,
              sample_url: `https://img3.gelbooru.com/samples/1/2/sample_${md5}.jpg`,
              preview_url: `https://img3.gelbooru.com/thumbnails/1/2/thumbnail_${md5}.jpg`,
              tags: 'comic',
              rating: 'general',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('gelbooru.com') && url.includes('id=101')) {
      return new Response(
        JSON.stringify({
          post: [
            {
              id: 101,
              md5,
              parent_id: 100,
              has_children: 1,
              file_url: `https://img3.gelbooru.com/images/1/2/${md5}.jpg`,
              sample_url: `https://img3.gelbooru.com/samples/1/2/sample_${md5}.jpg`,
              preview_url: `https://img3.gelbooru.com/thumbnails/1/2/thumbnail_${md5}.jpg`,
              tags: 'comic',
              rating: 'general',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('gelbooru.com') && url.includes('parent%3A100')) {
      return new Response(
        JSON.stringify({
          post: [
            {
              id: 101,
              md5,
              parent_id: 100,
              has_children: 1,
              file_url: `https://img3.gelbooru.com/images/1/2/${md5}.jpg`,
              sample_url: `https://img3.gelbooru.com/samples/1/2/sample_${md5}.jpg`,
              preview_url: `https://img3.gelbooru.com/thumbnails/1/2/thumbnail_${md5}.jpg`,
              tags: 'comic',
              rating: 'general',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('gelbooru.com') && url.includes('parent%3A101')) {
      return new Response(
        JSON.stringify({
          post: [
            {
              id: 102,
              md5,
              parent_id: 101,
              has_children: 0,
              file_url: `https://img3.gelbooru.com/images/1/2/${md5}.jpg`,
              sample_url: `https://img3.gelbooru.com/samples/1/2/sample_${md5}.jpg`,
              preview_url: `https://img3.gelbooru.com/thumbnails/1/2/thumbnail_${md5}.jpg`,
              tags: 'comic',
              rating: 'general',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ post: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  try {
    // Starting from page 3 (id=102, parentId=101), walks up to root 100 and collects 100 -> 101 -> 102
    const fam = await fetchPostFamily('gelbooru', '102', '101');
    assert.equal(fam.rootId, '100');
    assert.deepEqual(
      fam.posts.map((p) => p.id),
      ['100', '101', '102']
    );
  } finally {
    setUpstreamFetch((input, init) => globalThis.fetch(input, init));
  }
});

test('mixBoardPostsOrganic avoids long same-booru streaks and rigid 1-by-1 repetition while preserving board order', () => {
  const boards: Array<BoardPost['source']> = ['danbooru', 'gelbooru', 'rule34', 'paheal', 'tbib'];
  const groups = boards.map((src, bIdx) =>
    Array.from({ length: bIdx === 0 ? 18 : 12 }, (_, i) =>
      makePost({ uid: `${src}:${100 - i}`, id: String(100 - i), source: src })
    )
  );

  const mixed = mixBoardPostsOrganic(groups);
  assert.equal(mixed.length, 18 + 12 * 4);

  // Verify no board ever exceeds 3 consecutive posts (strictly capped at <=2 while multiple boards remain)
  let maxStreak = 1;
  let curStreak = 1;
  for (let i = 1; i < mixed.length; i++) {
    if (mixed[i].source === mixed[i - 1].source) {
      curStreak++;
      if (curStreak > maxStreak) maxStreak = curStreak;
    } else {
      curStreak = 1;
    }
  }
  assert.ok(maxStreak <= 3, `Expected max same-booru streak <= 3, got ${maxStreak}`);

  // Verify per-board internal ordering is strictly preserved
  for (const src of boards) {
    const ids = mixed.filter((p) => p.source === src).map((p) => Number(p.id));
    for (let i = 1; i < ids.length; i++) {
      assert.ok(ids[i] < ids[i - 1], `Expected descending order preserved for ${src}`);
    }
  }

  // Verify it is NOT rigid A,B,C,D,E,A,B,C,D,E alternation
  const firstTenSources = mixed.slice(0, 10).map((p) => p.source);
  const rigidPattern = [...boards, ...boards];
  assert.notDeepEqual(firstTenSources, rigidPattern);
});

test('Offline Downloads Vault merges metadata with native Android files and rewrites URLs to /api/local-media', () => {
  const savedPost = makePost({
    uid: 'danbooru:555',
    id: '555',
    source: 'danbooru',
    author: 'wlop',
    tags: ['wlop', 'night_sky'],
  });
  let entries = recordDownloadedPost([], savedPost, 'danbooru_555_wlop.jpg', {
    isPrivate: true,
    sizeBytes: 1_500_000,
    now: 2000,
  });
  assert.equal(entries.length, 1);

  const vault = buildOfflineVaultPosts(
    entries,
    [
      {
        filename: 'danbooru_555_wlop.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1_500_000,
        modifiedAt: 2000,
        isPrivate: true,
      },
      {
        filename: 'rule34_999_legacy_artist.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 8_400_000,
        modifiedAt: 3000,
        isPrivate: false,
      },
    ],
    true
  );

  assert.equal(vault.length, 2);
  // Most recent download first (modifiedAt 3000)
  assert.equal(vault[0].uid, 'rule34:999');
  assert.equal(vault[0].mediaType, 'video');
  assert.equal(vault[0].videoUrl, '/api/local-media?file=rule34_999_legacy_artist.mp4');
  assert.equal(vault[0].author, 'legacy artist');

  // Metadata-backed entry keeps its full tags while loading locally offline
  assert.equal(vault[1].uid, 'danbooru:555');
  assert.deepEqual(vault[1].tags, ['wlop', 'night_sky']);
  assert.equal(vault[1].fullUrl, '/api/local-media?file=danbooru_555_wlop.jpg');
  assert.equal(vault[1].vaultIsPrivate, true);
  assert.equal(formatBytes(1_500_000), '1.4 MB');

  entries = removeDownloadedPostEntry(entries, 'danbooru:555');
  assert.equal(entries.length, 0);
});
