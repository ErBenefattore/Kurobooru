import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBlacklistToQuery,
  applyTagAction,
  calculateSeekTime,
  extractActiveSearchFragment,
  filterAiPosts,
  filterPostsByExcludedTags,
  filterPostsByRatings,
  filterPostsBySiteBlacklists,
  formatTagCount,
  formatTagQuery,
  getEffectiveBlacklistForSource,
  interleavePosts,
  isAiGeneratedPost,
  mergeAndSortTagSuggestions,
  mergeTagTokensIntoQuery,
  normalizeTag,
  parseManualTagInput,
  parseTagQuery,
  removeTagFromQuery,
  replaceActiveSearchFragment,
} from './tagQuery';
import { filterFavourites, toggleFavouritePost } from './favourites';
import type { BoardPost } from '../types/post';

function makePost(
  uid: string,
  source: BoardPost['source'],
  tags: string[],
  title = uid
): BoardPost {
  return {
    uid,
    id: uid,
    source,
    mediaType: 'image',
    title,
    author: null,
    tags,
    previewUrl: '/api/image',
    fullUrl: '/api/image',
    thumbUrl: '/api/image',
    videoUrl: null,
    postUrl: 'https://danbooru.donmai.us/',
    width: null,
    height: null,
    score: null,
    rating: null,
  };
}

test('normalizeTag cleans whitespace and prefixes', () => {
  assert.equal(normalizeTag('  blue sky  '), 'blue_sky');
  assert.equal(normalizeTag('-landscape'), 'landscape');
  assert.equal(normalizeTag('オリジナル,'), 'オリジナル');
});

test('parseTagQuery splits include and exclude tokens and deduplicates', () => {
  const tokens = parseTagQuery('scenery -clouds night_sky scenery');
  assert.deepEqual(tokens, [
    { raw: 'scenery', tag: 'scenery', excluded: false },
    { raw: '-clouds', tag: 'clouds', excluded: true },
    { raw: 'night_sky', tag: 'night_sky', excluded: false },
  ]);
  assert.equal(formatTagQuery(tokens), 'scenery -clouds night_sky');
});

test('applyTagAction handles only, add, and exclude transitions accurately', () => {
  assert.equal(applyTagAction('scenery -night', 'forest', 'only'), 'forest');
  assert.equal(
    applyTagAction('scenery -night', 'forest', 'add'),
    'scenery -night forest'
  );
  assert.equal(
    applyTagAction('scenery -night', 'night', 'add'),
    'scenery night'
  );
  assert.equal(
    applyTagAction('scenery forest', 'forest', 'exclude'),
    'scenery -forest'
  );
  assert.equal(
    applyTagAction('scenery', 'monochrome', 'exclude'),
    'scenery -monochrome'
  );
});

test('removeTagFromQuery removes matching include or exclude tag', () => {
  assert.equal(
    removeTagFromQuery('scenery -monochrome sky', 'monochrome'),
    'scenery sky'
  );
  assert.equal(removeTagFromQuery('scenery sky', 'scenery'), 'sky');
});

test('isAiGeneratedPost and filterAiPosts detect and remove AI-tagged posts without false positives', () => {
  const human = makePost('1', 'danbooru', ['scenery', 'blue_hair']);
  const aiTagged = makePost('2', 'rule34', ['blue_hair', 'ai_generated']);
  const sdTagged = makePost('3', 'gelbooru', ['stable_diffusion', '1girl']);
  const negatedTag = makePost('4', 'rule34', ['not_ai_generated', '1girl']);
  const assistedTag = makePost('5', 'danbooru', ['ai_assisted', '1girl']);
  const negatedTitle = {
    ...makePost('6', 'rule34video', []),
    title: 'Hand animated (not AI-generated)',
  };
  const taggedTitleMention = {
    ...makePost('7', 'paheal', ['1girl', 'parody']),
    title: 'Parody of Stable Diffusion',
  };

  assert.equal(isAiGeneratedPost(human), false);
  assert.equal(isAiGeneratedPost(aiTagged), true);
  assert.equal(isAiGeneratedPost(sdTagged), true);
  assert.equal(isAiGeneratedPost(negatedTag), false);
  assert.equal(isAiGeneratedPost(assistedTag), false);
  assert.equal(isAiGeneratedPost(negatedTitle), false);
  assert.equal(isAiGeneratedPost(taggedTitleMention), false);

  assert.deepEqual(
    filterAiPosts([human, aiTagged, sdTagged, negatedTag, assistedTag], true).map((p) => p.uid),
    ['1', '4', '5']
  );
  assert.equal(filterAiPosts([human, aiTagged, sdTagged], false).length, 3);
});

test('filterPostsByRatings filters independently per rating category', () => {
  const safePost = { ...makePost('1', 'danbooru', ['1girl']), rating: 'general' };
  const sensitivePost = { ...makePost('2', 'danbooru', ['1girl']), rating: 'sensitive' };
  const questionablePost = { ...makePost('3', 'tbib', ['1girl']), rating: 'questionable' };
  const explicitPost = { ...makePost('4', 'danbooru', ['1girl']), rating: 'explicit' };
  const unratedPost = { ...makePost('5', 'paheal', ['1girl']), rating: null };
  const all = [safePost, sensitivePost, questionablePost, explicitPost, unratedPost];

  assert.deepEqual(
    filterPostsByRatings(all, {
      general: false,
      sensitive: false,
      questionable: false,
      explicit: true,
    }).map((p) => p.uid),
    ['4', '5']
  );

  assert.deepEqual(
    filterPostsByRatings(all, {
      general: false,
      sensitive: true,
      questionable: true,
      explicit: true,
    }).map((p) => p.uid),
    ['2', '3', '4', '5']
  );

  assert.deepEqual(
    filterPostsByRatings(all, {
      general: true,
      sensitive: false,
      questionable: true,
      explicit: false,
    }).map((p) => p.uid),
    ['1', '3']
  );
});

test('filterPostsByExcludedTags and per-site blacklists filter accurately', () => {
  const posts = [
    makePost('1', 'danbooru', ['scenery', 'blue_sky']),
    makePost('2', 'danbooru', ['scenery', 'monochrome']),
    makePost('3', 'gelbooru', ['scenery', 'night sky']),
  ];

  const tokens = parseTagQuery('scenery -monochrome -night_sky');
  assert.deepEqual(
    filterPostsByExcludedTags(posts, tokens).map((p) => p.uid),
    ['1']
  );

  const siteFiltered = filterPostsBySiteBlacklists(
    posts,
    { gelbooru: ['night_sky'] },
    true
  );
  assert.deepEqual(
    siteFiltered.map((p) => p.uid),
    ['1', '2']
  );

  const effective = getEffectiveBlacklistForSource('rule34', ['gore'], {
    danbooru: ['sketch'],
    paheal: [],
    rule34: ['3d', 'gore'],
    gelbooru: [],
    tbib: [],
    allthefallen: [],
    rule34video: [],
  });
  assert.deepEqual(effective, ['gore', '3d']);
});

test('interleavePosts mixes sources fairly and deduplicates by uid', () => {
  const merged = interleavePosts([
    [makePost('d1', 'danbooru', []), makePost('d2', 'danbooru', [])],
    [makePost('p1', 'paheal', []), makePost('d1', 'danbooru', [])],
    [makePost('r1', 'rule34', [])],
  ]);

  assert.deepEqual(
    merged.map((p) => p.uid),
    ['d1', 'p1', 'r1', 'd2']
  );
});

test('extractActiveSearchFragment and replaceActiveSearchFragment preserve prefixes and exclusion minus', () => {
  assert.deepEqual(extractActiveSearchFragment('scenery -sk'), {
    prefix: 'scenery ',
    term: 'sk',
    excluded: true,
  });
  assert.equal(
    replaceActiveSearchFragment('scenery -sk', 'skyrim'),
    'scenery -skyrim '
  );
  assert.equal(replaceActiveSearchFragment('sk', 'sky'), 'sky ');
  assert.deepEqual(extractActiveSearchFragment('scenery '), {
    prefix: 'scenery ',
    term: '',
    excluded: false,
  });
});

test('parseManualTagInput supports multi-word tags without underscores, commas, exclusions, and pasted booru lists', () => {
  assert.deepEqual(parseManualTagInput('blue hair'), [
    { raw: 'blue_hair', tag: 'blue_hair', excluded: false },
  ]);
  assert.deepEqual(parseManualTagInput('-long hair'), [
    { raw: '-long_hair', tag: 'long_hair', excluded: true },
  ]);
  assert.deepEqual(
    parseManualTagInput('miku hatsune', [{ tag: 'hatsune_miku' }]),
    [{ raw: 'hatsune_miku', tag: 'hatsune_miku', excluded: false }]
  );
  assert.deepEqual(
    parseManualTagInput('blue hair, long hair, -monochrome'),
    [
      { raw: 'blue_hair', tag: 'blue_hair', excluded: false },
      { raw: 'long_hair', tag: 'long_hair', excluded: false },
      { raw: '-monochrome', tag: 'monochrome', excluded: true },
    ]
  );
  assert.deepEqual(parseManualTagInput('blue_hair long_hair -monochrome'), [
    { raw: 'blue_hair', tag: 'blue_hair', excluded: false },
    { raw: 'long_hair', tag: 'long_hair', excluded: false },
    { raw: '-monochrome', tag: 'monochrome', excluded: true },
  ]);
  assert.equal(
    mergeTagTokensIntoQuery('blue_hair', [
      { raw: '-monochrome', tag: 'monochrome', excluded: true },
      { raw: 'long_hair', tag: 'long_hair', excluded: false },
    ]),
    'blue_hair -monochrome long_hair'
  );
});

test('mergeAndSortTagSuggestions filters by typed letters, preserves categories, and sorts descending by count', () => {
  const merged = mergeAndSortTagSuggestions(
    [
      { tag: 'skyrim', count: 18945, source: 'rule34', category: 'copyright' },
      { tag: 'sky', count: 217096, source: 'rule34' },
      { tag: 'sky', count: 520000, source: 'danbooru', category: 'general' },
      { tag: 'unrelated', count: 999999, source: 'rule34' },
      { tag: '空', translation: 'sky', count: 310000, source: 'paheal' },
      { tag: 'skyscraper', count: 4856, source: 'rule34' },
    ],
    'sk'
  );

  assert.deepEqual(
    merged.map((m) => [m.tag, m.count]),
    [
      ['sky', 520000],
      ['空', 310000],
      ['skyrim', 18945],
      ['skyscraper', 4856],
    ]
  );
  assert.equal(merged[0].category, 'general');
  assert.equal(merged[2].category, 'copyright');
  assert.deepEqual(merged[0].sources, ['rule34', 'danbooru']);
  assert.equal(formatTagCount(217096), '217,096');
  assert.equal(formatTagCount(236092992), '236.1M');
});

test('calculateSeekTime clamps 10s forward and backward seeks within bounds', () => {
  assert.equal(calculateSeekTime(5, -10, 60), 0);
  assert.equal(calculateSeekTime(15, -10, 60), 5);
  assert.equal(calculateSeekTime(15, 10, 60), 25);
  assert.equal(calculateSeekTime(55, 10, 60), 60);
});

test('applyBlacklistToQuery appends exclusions only when enabled and respects explicit searches', () => {
  assert.equal(
    applyBlacklistToQuery('pokemon', ['gore', 'scat'], false),
    'pokemon'
  );
  assert.equal(applyBlacklistToQuery('pokemon', [], true), 'pokemon');
  assert.equal(
    applyBlacklistToQuery('pokemon', ['gore', 'ai_generated'], true),
    'pokemon -gore -ai_generated'
  );
  assert.equal(
    applyBlacklistToQuery('ai_generated', ['gore', 'ai_generated'], true),
    'ai_generated -gore'
  );
});

test('mergeAndSortTagSuggestions preserves verbatim casing/spacing when preserveExact is true', () => {
  const exact = mergeAndSortTagSuggestions(
    [
      { tag: 'One Piece', count: 4200, source: 'rule34video', category: 'copyright' },
      { tag: 'One_Piece', count: 900, source: 'rule34video' },
    ],
    'one p',
    10,
    true
  );
  assert.equal(exact.length, 1);
  assert.equal(exact[0].tag, 'One Piece');
  assert.equal(exact[0].count, 4200);
});

test('toggleFavouritePost and filterFavourites persist, toggle, and filter by site and tags', () => {
  const p1 = makePost('danbooru:1', 'danbooru', ['blue_hair', 'scenery'], 'Sunset Hill');
  const p2 = makePost('rule34video:2', 'rule34video', ['One Piece', '3D'], 'Pirate Clip');

  let favs = toggleFavouritePost([], p1, 1000);
  favs = toggleFavouritePost(favs, p2, 2000);
  assert.deepEqual(
    favs.map((f) => f.uid),
    ['rule34video:2', 'danbooru:1']
  );

  assert.deepEqual(
    filterFavourites(favs, 'rule34video', '').map((f) => f.uid),
    ['rule34video:2']
  );
  assert.deepEqual(
    filterFavourites(favs, 'all', 'one_piece').map((f) => f.uid),
    ['rule34video:2']
  );
  assert.deepEqual(
    filterFavourites(favs, 'all', '-scenery').map((f) => f.uid),
    ['rule34video:2']
  );

  favs = toggleFavouritePost(favs, p2, 3000);
  assert.deepEqual(
    favs.map((f) => f.uid),
    ['danbooru:1']
  );
});
