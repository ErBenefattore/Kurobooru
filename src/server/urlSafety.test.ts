import test from 'node:test';
import assert from 'node:assert/strict';
import {
  categorizeTagsFromTypeMap,
  deriveRule34VideoHighResPoster,
  extractRule34VideoBestMp4,
  extractRule34VideoQualities,
  isAllowedMediaUrl,
  isVideoPost,
  mp4NeedsTailMoov,
  normalizeKeyPairCredentials,
  parseAllTheFallenPostsJson,
  parseDanbooruAutocompleteJson,
  parseDanbooruPostsJson,
  parseDanbooruTagTypesJson,
  parseGelbooruAutocompleteJson,
  parseGelbooruJson,
  parsePahealAutocompleteJson,
  parsePahealXml,
  parseRule34AutocompleteJson,
  parseRule34TagTypesXml,
  parseRule34VideoAutocompleteJson,
  parseRule34VideoDetailTags,
  parseRule34VideoListHtml,
  parseRule34XxxJson,
  parseTbibAutocompleteJson,
  parseTbibTagListHtml,
  parseTbibXml,
  pickQualityVariant,
} from './urlSafety';

test('isAllowedMediaUrl permits only the 5 active board domains and blocks SSRF/untrusted sites', () => {
  assert.equal(
    isAllowedMediaUrl('https://cdn.donmai.us/sample/ab/cd/sample.jpg', 'danbooru'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://r34i.paheal-cdn.net/aa/bb/file', 'paheal'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://r34t.paheal.net/_thumbs/hash/thumb.jpg', 'paheal'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://api-cdn.rule34.xxx/images/1/abc.jpg', 'rule34'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://img3.gelbooru.com/images/1/a.jpg', 'gelbooru'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://tbib.org/images/3372/abc.jpg', 'tbib'),
    true
  );
  assert.equal(
    isAllowedMediaUrl(
      'https://booru.allthefallen.moe/data/sample/sample-abc.jpg',
      'allthefallen'
    ),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://rule34video.com/get_file/1/abc_720p.mp4', 'rule34video'),
    true
  );
  assert.equal(
    isAllowedMediaUrl('https://s05.boomio-cdn.com/videos/abc_720p.mp4', 'rule34video'),
    true
  );

  // Untrusted sites and SSRF vectors must be rejected
  assert.equal(
    isAllowedMediaUrl('https://i.pximg.net/img-original/img/a.jpg'),
    false
  );
  assert.equal(
    isAllowedMediaUrl('https://img2.rule34.us/images/1/a.jpg'),
    false
  );
  assert.equal(isAllowedMediaUrl('http://cdn.donmai.us/a.jpg'), false);
  assert.equal(isAllowedMediaUrl('https://127.0.0.1/secret'), false);
  assert.equal(isAllowedMediaUrl('https://localhost:3000/api'), false);
  assert.equal(isAllowedMediaUrl('https://evil.example.com/a.jpg'), false);
});

test('normalizeKeyPairCredentials handles pasted query snippets, quotes, prefixes, and swapped key/ID', () => {
  assert.deepEqual(
    normalizeKeyPairCredentials(
      '&api_key=abcdef1234567890&user_id=987654',
      ''
    ),
    { apiKey: 'abcdef1234567890', userId: '987654' }
  );
  assert.deepEqual(
    normalizeKeyPairCredentials('"987654"', '"abcdef1234567890"'),
    { apiKey: 'abcdef1234567890', userId: '987654' }
  );
  assert.deepEqual(
    normalizeKeyPairCredentials('api_key=deadbeef99', 'user_id=4242'),
    { apiKey: 'deadbeef99', userId: '4242' }
  );
  assert.equal(normalizeKeyPairCredentials('', '1234'), null);
});

test('isVideoPost detects mp4/webm URLs and video hint tags', () => {
  assert.equal(isVideoPost(['blue_hair'], 'https://cdn.donmai.us/a.mp4'), true);
  assert.equal(isVideoPost(['video'], 'https://r34i.paheal-cdn.net/aa/bb/hash'), true);
  assert.equal(isVideoPost(['blue_hair'], 'https://cdn.donmai.us/a.jpg'), false);
});

test('parseDanbooruPostsJson extracts categorized tags and HD 720x720 video poster', () => {
  const posts = parseDanbooruPostsJson([
    {
      id: 101,
      file_ext: 'jpg',
      preview_file_url: 'https://cdn.donmai.us/180x180/a.jpg',
      large_file_url: 'https://cdn.donmai.us/sample/a.jpg',
      file_url: 'https://cdn.donmai.us/original/a.jpg',
      image_width: 1200,
      image_height: 800,
      score: 42,
      rating: 'g',
      tag_string: 'blue_hair scenery outdoors highres',
      tag_string_artist: 'cool_artist',
      tag_string_copyright: 'original_series',
      tag_string_character: 'hero_girl',
      tag_string_general: 'blue_hair scenery outdoors',
      tag_string_meta: 'highres',
    },
    {
      id: 102,
      file_ext: 'mp4',
      preview_file_url: 'https://cdn.donmai.us/180x180/v.jpg',
      file_url: 'https://cdn.donmai.us/original/v.mp4',
      tag_string: 'animated mp4',
      media_asset: {
        variants: [
          { type: '180x180', url: 'https://cdn.donmai.us/180x180/v.jpg', file_ext: 'jpg' },
          { type: '720x720', url: 'https://cdn.donmai.us/720x720/v.webp', file_ext: 'webp' },
        ],
      },
    },
    {
      id: 103,
      file_ext: 'zip',
      preview_file_url: 'https://cdn.donmai.us/180x180/z.jpg',
      file_url: 'https://cdn.donmai.us/original/z.zip',
    },
  ]);

  assert.equal(posts.length, 2);
  assert.equal(posts[0].uid, 'danbooru:101');
  assert.equal(posts[0].mediaType, 'image');
  assert.equal(posts[0].author, 'cool artist');
  assert.deepEqual(posts[0].categorizedTags?.artists, ['cool_artist']);
  assert.deepEqual(posts[0].categorizedTags?.copyrights, ['original_series']);
  assert.deepEqual(posts[0].categorizedTags?.characters, ['hero_girl']);
  assert.deepEqual(posts[0].categorizedTags?.meta, ['highres']);
  assert.equal(posts[1].mediaType, 'video');
  assert.ok(posts[1].videoUrl?.startsWith('/api/video?'));
  assert.ok(posts[1].previewUrl.includes('720x720'));
});

test('parsePahealXml parses XML entries and detects video posts via file_name', () => {
  const xml = `
    <posts count="2">
      <post id="5001" width="1024" height="768" score="9" author="alice"
        file_name="clip.mp4"
        file_url="https://r34i.paheal-cdn.net/aa/bb/abcdef"
        preview_url="https://r34t.paheal.net/_thumbs/abcdef/thumb.jpg"
        tags="animated_video blue_hair" />
      <post id="5002" width="800" height="600" score="4" author="bob"
        file_name="art.png"
        file_url="https://r34i.paheal-cdn.net/cc/dd/123456"
        preview_url="https://r34t.paheal.net/_thumbs/123456/thumb.jpg"
        tags="scenery night_sky" />
    </posts>
  `;
  const posts = parsePahealXml(xml);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].source, 'paheal');
  assert.equal(posts[0].mediaType, 'video');
  assert.ok(posts[0].videoUrl?.includes('source=paheal'));
  assert.equal(posts[1].mediaType, 'image');
  assert.equal(posts[1].postUrl, 'https://rule34.paheal.net/post/view/5002');
});

test('parseRule34XxxJson and parseGelbooruJson parse posts cleanly', () => {
  const r34Posts = parseRule34XxxJson([
    {
      id: 9001,
      tags: 'forest sunset highres',
      preview_url: 'https://api-cdn.rule34.xxx/thumbnails/1/thumbnail_abc.jpg',
      sample_url: 'https://api-cdn.rule34.xxx/samples/1/sample_abc.jpg',
      file_url: 'https://api-cdn.rule34.xxx/images/1/abc.jpg',
      width: 1920,
      height: 1080,
      score: 12,
      rating: 'safe',
      owner: 'uploader1',
    },
  ]);
  assert.equal(r34Posts.length, 1);
  assert.equal(r34Posts[0].uid, 'rule34:9001');
  assert.equal(r34Posts[0].tagsLoaded, false);

  const gelPosts = parseGelbooruJson({
    post: [
      {
        id: 8888,
        tags: 'blue_hair animated gif',
        preview_url: 'https://img3.gelbooru.com/thumbnails/1/thumbnail_xyz.jpg',
        sample_url: 'https://img3.gelbooru.com/samples/1/sample_xyz.jpg',
        file_url: 'https://img3.gelbooru.com/images/1/xyz.gif',
        width: 800,
        height: 600,
        score: 77,
        rating: 'general',
        owner: 'geluser',
      },
    ],
  });
  assert.equal(gelPosts.length, 1);
  assert.equal(gelPosts[0].uid, 'gelbooru:8888');
  assert.equal(gelPosts[0].isAnimatedGif, true);
  assert.equal(
    gelPosts[0].postUrl,
    'https://gelbooru.com/index.php?page=post&s=view&id=8888'
  );

  const tbibXml = `
    <posts count="2" offset="0">
      <post id="29026148" width="1486" height="2702" score="15" rating="s"
        file_url="https://tbib.org/images/3372/abc.jpg"
        sample_url="https://tbib.org/samples/3372/sample_abc.jpg"
        preview_url="https://tbib.org/thumbnails/3372/thumbnail_abc.jpg"
        tags=" 1girl highres white_hair " />
      <post id="7512736" width="600" height="338" score="2" rating="e"
        file_url="https://tbib.org/images/6760/anim.gif"
        sample_url="https://tbib.org/images/6760/anim.gif"
        preview_url="https://tbib.org/thumbnails/6760/thumbnail_anim.jpg"
        tags=" 1girl animated video webm " />
    </posts>
  `;
  const tbibPosts = parseTbibXml(tbibXml);
  assert.equal(tbibPosts.length, 2);
  assert.equal(tbibPosts[0].uid, 'tbib:29026148');
  assert.equal(tbibPosts[0].rating, 'safe');
  assert.equal(tbibPosts[0].tags.length, 3);
  assert.equal(
    tbibPosts[0].postUrl,
    'https://tbib.org/index.php?page=post&s=view&id=29026148'
  );
  // Animated GIF tagged with video/webm must remain image/GIF, not broken video
  assert.equal(tbibPosts[1].mediaType, 'image');
  assert.equal(tbibPosts[1].isAnimatedGif, true);

  const tbibAuto = parseTbibAutocompleteJson([
    { label: 'blue_hair (1440388)', value: 'blue_hair' },
  ]);
  assert.deepEqual(tbibAuto, [
    { tag: 'blue_hair', count: 1440388, source: 'tbib' },
  ]);

  const tbibListHtml = `
    <tr><td>13003</td><td><span class="tag-type-character"><a href="index.php?page=post&amp;s=list&amp;tags=furina_%28genshin_impact%29">furina_(genshin_impact)</a></span></td><td>character</td></tr>
  `;
  assert.deepEqual(parseTbibTagListHtml(tbibListHtml), [
    {
      tag: 'furina_(genshin_impact)',
      count: 13003,
      source: 'tbib',
      category: 'character',
    },
  ]);

  const atfPosts = parseAllTheFallenPostsJson([
    {
      id: 4242,
      file_ext: 'jpg',
      preview_file_url: 'https://booru.allthefallen.moe/data/preview/abc.jpg',
      large_file_url: 'https://booru.allthefallen.moe/data/sample/abc.jpg',
      file_url: 'https://booru.allthefallen.moe/data/original/abc.jpg',
      image_width: 1200,
      image_height: 1600,
      score: 18,
      rating: 'q',
      tag_string: '1girl blue_hair',
      tag_string_artist: 'demo_artist',
      tag_string_general: '1girl blue_hair',
    },
  ]);
  assert.equal(atfPosts.length, 1);
  assert.equal(atfPosts[0].uid, 'allthefallen:4242');
  assert.equal(atfPosts[0].source, 'allthefallen');
  assert.equal(atfPosts[0].postUrl, 'https://booru.allthefallen.moe/posts/4242');
});

test('parseRule34TagTypesXml categorizes tags by booru tag type codes', () => {
  const xml = `
    <tags>
      <tag type="1" name="picote" />
      <tag type="3" name="my_series" />
      <tag type="4" name="mya_valence" />
      <tag type="0" name="blue_hair" />
      <tag type="5" name="highres" />
    </tags>
  `;
  const categorized = parseRule34TagTypesXml(xml, [
    'picote',
    'my_series',
    'mya_valence',
    'blue_hair',
    'highres',
  ]);
  assert.deepEqual(categorized.artists, ['picote']);
  assert.deepEqual(categorized.copyrights, ['my_series']);
  assert.deepEqual(categorized.characters, ['mya_valence']);
  assert.deepEqual(categorized.general, ['blue_hair']);
  assert.deepEqual(categorized.meta, ['highres']);
});

test('parseDanbooruTagTypesJson and categorizeTagsFromTypeMap categorize Rule34 tags and infer artist/series OC characters', () => {
  const typeMap = parseDanbooruTagTypesJson([
    { name: 'picote', category: 1 },
    { name: 'overwatch', category: 3 },
    { name: 'blue_hair', category: 0 },
    { name: 'animated', category: 5 },
    { name: 'gif', category: 5 },
    { name: 'tagme', category: 5 },
  ]);

  const categorized = categorizeTagsFromTypeMap(
    [
      'picote',
      'filia_da_puta_(picote)',
      'mya_valence_(picote)',
      'overwatch',
      'blue_hair',
      'animated',
      'gif',
      'tagme',
    ],
    typeMap
  );

  assert.deepEqual(categorized.artists, ['picote']);
  assert.deepEqual(categorized.copyrights, ['overwatch']);
  assert.deepEqual(categorized.characters, [
    'filia_da_puta_(picote)',
    'mya_valence_(picote)',
  ]);
  assert.deepEqual(categorized.general, ['blue_hair']);
  assert.deepEqual(categorized.meta, ['animated', 'gif', 'tagme']);
});

test('parseRule34VideoListHtml derives HD preview.jpg, omits fake title-word tags, and parseRule34VideoDetailTags extracts real categories', () => {
  assert.equal(
    deriveRule34VideoHighResPoster(
      'https://rule34video.com/contents/videos_screenshots/4760000/4760039/336x189/1.jpg'
    ),
    'https://rule34video.com/contents/videos_screenshots/4760000/4760039/preview.jpg'
  );

  const listHtml = `
    <div class="item" data-video-card-id="777123">
      <a href="https://rule34video.com/video/777123/forest-demo/" title="Forest Demo Clip">
        <img data-original="https://rule34video.com/contents/videos_screenshots/777000/777123/336x189/1.jpg"
             data-preview="https://rule34video.com/contents/videos_screenshots/777000/777123/preview.mp4" />
      </a>
      <div class="video_title">Forest Demo Clip</div>
    </div>
  `;
  const posts = parseRule34VideoListHtml(listHtml);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].source, 'rule34video');
  assert.equal(posts[0].mediaType, 'video');
  assert.equal(posts[0].title, 'Forest Demo Clip');
  assert.deepEqual(posts[0].tags, []);
  assert.equal(posts[0].tagsLoaded, false);
  assert.ok(posts[0].previewUrl.includes('preview.jpg'));
  assert.equal(posts[0].previewVideoUrl, null);

  const detailHtml = `
    video_url: 'https://rule34video.com/get_file/1/hash/clip_360p.mp4/',
    video_alt_url: 'https://rule34video.com/get_file/1/hash/clip_720p.mp4/',
    <div id="tab_video_info">
      <div class="vp-group">
        <div class="vp-group__title">Artist</div>
        <a href="https://rule34video.com/models/studio-a/">Studio A</a>
      </div>
      <div class="vp-group">
        <div class="vp-group__title">Categories</div>
        <a href="https://rule34video.com/categories/overwatch/">Overwatch</a>
      </div>
      <div class="vp-group">
        <div class="vp-group__title">Characters</div>
        <a href="https://rule34video.com/tags/tracer/">Tracer</a>
      </div>
      <div class="vp-group">
        <div class="vp-group__title">Tags</div>
        <a href="https://rule34video.com/tags/3d/">3D</a>
        <a href="https://rule34video.com/tags/blue-hair/">Blue Hair</a>
        <a href="#">+ Suggest</a>
      </div>
    </div>
  `;
  assert.equal(
    extractRule34VideoBestMp4(detailHtml),
    'https://rule34video.com/get_file/1/hash/clip_720p.mp4/'
  );

  const multiQualityHtml = `
    video_url: 'https://rule34video.com/get_file/1/hash/clip_360p.mp4/',
    video_alt_url: 'https://rule34video.com/get_file/1/hash/clip_720p.mp4/',
    video_alt_url2: 'https://rule34video.com/get_file/1/hash/clip_1080p.mp4/',
    video_alt_url3: 'https://rule34video.com/get_file/1/hash/clip_2160p.mp4/',
  `;
  const qualities = extractRule34VideoQualities(multiQualityHtml);
  assert.deepEqual(
    qualities.map((q) => q.id),
    ['2160p', '1080p', '720p', '360p']
  );
  assert.equal(
    extractRule34VideoBestMp4(multiQualityHtml),
    'https://rule34video.com/get_file/1/hash/clip_2160p.mp4/'
  );
  assert.equal(pickQualityVariant(qualities, 'max')?.id, '2160p');
  assert.equal(pickQualityVariant(qualities, '720p')?.id, '720p');
  assert.equal(pickQualityVariant(qualities, '480p')?.id, '360p');

  const parsedDetail = parseRule34VideoDetailTags(detailHtml);
  assert.deepEqual(parsedDetail.categorizedTags.artists, ['Studio A']);
  assert.deepEqual(parsedDetail.categorizedTags.copyrights, ['Overwatch']);
  assert.deepEqual(parsedDetail.categorizedTags.characters, ['Tracer']);
  assert.deepEqual(parsedDetail.categorizedTags.general, ['3D', 'Blue Hair']);
  assert.deepEqual(parsedDetail.categorizedTags.meta, []);
  assert.equal(parsedDetail.author, 'Studio A');

  // Verify large >30KB #tab_video_info sections with 45+ tags are NOT truncated
  const manyTagChips = Array.from({ length: 45 }, (_, idx) => {
    const pad = 'x'.repeat(650);
    return `<span class="tag_vote_chip" data-pad="${pad}"><a class="tag_item" href="https://rule34video.com/tags/tag-${idx}/">tag ${idx}</a></span>`;
  }).join('\n');
  const hugeDetailHtml = `
    <div id="tab_video_info">
      <div class="vp-group"><div class="vp-group__title">Tags</div>${manyTagChips}<a href="#">+ Suggest</a></div>
    </div>
    <div id="tab_comments"><a href="https://rule34video.com/tags/comment-leak/">comment leak</a></div>
  `;
  const parsedHuge = parseRule34VideoDetailTags(hugeDetailHtml);
  assert.equal(parsedHuge.categorizedTags.general.length, 45);
  assert.equal(parsedHuge.categorizedTags.general[44], 'tag 44');
  assert.equal(parsedHuge.tags.includes('comment leak'), false);
});

test('autocomplete parsers normalize all 5 board responses', () => {
  const danbooru = parseDanbooruAutocompleteJson([
    { value: 'blue_hair', post_count: 512000, category: 0 },
  ]);
  assert.deepEqual(danbooru, [
    { tag: 'blue_hair', count: 512000, source: 'danbooru', category: 'general' },
  ]);

  const paheal = parsePahealAutocompleteJson({
    blue_hair: { count: 92000 },
  });
  assert.deepEqual(paheal, [
    { tag: 'blue_hair', count: 92000, source: 'paheal' },
  ]);

  const rule34 = parseRule34AutocompleteJson([
    { label: 'blue_hair (800,417)', value: 'blue_hair' },
  ]);
  assert.deepEqual(rule34, [
    { tag: 'blue_hair', count: 800417, source: 'rule34' },
  ]);

  const gelbooru = parseGelbooruAutocompleteJson([
    { value: 'blue_hair', post_count: '1405509', category: 'tag' },
  ]);
  assert.deepEqual(gelbooru, [
    { tag: 'blue_hair', count: 1405509, source: 'gelbooru', category: 'general' },
  ]);

  const r34v = parseRule34VideoAutocompleteJson(
    { items: [{ id: 55, title: 'Naruto', total: 1200 }] },
    'category'
  );
  assert.deepEqual(r34v, [
    {
      tag: 'Naruto',
      count: 1200,
      source: 'rule34video',
      category: 'copyright',
      r34vId: '55',
      r34vKind: 'category',
    },
  ]);
});

function makeIsoBoxHeader(type: string, size: number): Uint8Array {
  const buf = new Uint8Array(8);
  buf[0] = (size >>> 24) & 0xff;
  buf[1] = (size >>> 16) & 0xff;
  buf[2] = (size >>> 8) & 0xff;
  buf[3] = size & 0xff;
  buf[4] = type.charCodeAt(0);
  buf[5] = type.charCodeAt(1);
  buf[6] = type.charCodeAt(2);
  buf[7] = type.charCodeAt(3);
  return buf;
}

test('mp4NeedsTailMoov detects faststart vs moov-at-tail MP4s', () => {
  // Faststart: ftyp (24 bytes) + moov (64 bytes) + mdat (10000 bytes)
  const faststartHead = new Uint8Array(256);
  faststartHead.set(makeIsoBoxHeader('ftyp', 24), 0);
  faststartHead.set(makeIsoBoxHeader('moov', 64), 24);
  faststartHead.set(makeIsoBoxHeader('mdat', 10000), 88);
  assert.equal(mp4NeedsTailMoov(faststartHead, 10088), false);

  // Non-faststart: ftyp (24 bytes) + mdat extending past head
  const tailMoovHead = new Uint8Array(256);
  tailMoovHead.set(makeIsoBoxHeader('ftyp', 24), 0);
  tailMoovHead.set(makeIsoBoxHeader('mdat', 500000), 24);
  assert.equal(mp4NeedsTailMoov(tailMoovHead, 502000), true);

  // 64-bit largesize == 1 mdat box extending past head
  const largeHead = new Uint8Array(256);
  largeHead.set(makeIsoBoxHeader('ftyp', 24), 0);
  largeHead.set(makeIsoBoxHeader('mdat', 1), 24);
  largeHead[32] = 0;
  largeHead[33] = 0;
  largeHead[34] = 0;
  largeHead[35] = 0;
  largeHead[36] = 0;
  largeHead[37] = 0x10;
  largeHead[38] = 0;
  largeHead[39] = 0;
  assert.equal(mp4NeedsTailMoov(largeHead, 2000000), true);

  // Small complete file already within head
  assert.equal(mp4NeedsTailMoov(tailMoovHead, 256), false);
});

test('parseDanbooruPostsJson selects sample video variant for previewVideoUrl while keeping original videoUrl', () => {
  const posts = parseDanbooruPostsJson([
    {
      id: 999123,
      file_ext: 'mp4',
      file_url: 'https://cdn.donmai.us/original/ab/cd/abcd1234.mp4',
      large_file_url: 'https://cdn.donmai.us/sample/ab/cd/sample-abcd1234.jpg',
      preview_file_url: 'https://cdn.donmai.us/180x180/ab/cd/abcd1234.jpg',
      tag_string_general: 'animated',
      media_asset: {
        variants: [
          {
            type: '720x720',
            file_ext: 'jpg',
            url: 'https://cdn.donmai.us/720x720/ab/cd/abcd1234.jpg',
          },
          {
            type: 'sample',
            file_ext: 'mp4',
            url: 'https://cdn.donmai.us/sample/ab/cd/sample-abcd1234.mp4',
          },
          {
            type: 'original',
            file_ext: 'mp4',
            url: 'https://cdn.donmai.us/original/ab/cd/abcd1234.mp4',
          },
        ],
      },
    },
  ]);

  assert.equal(posts.length, 1);
  assert.equal(posts[0].mediaType, 'video');
  assert.ok(
    posts[0].videoUrl?.includes(
      encodeURIComponent('https://cdn.donmai.us/original/ab/cd/abcd1234.mp4')
    )
  );
  assert.ok(
    posts[0].previewVideoUrl?.includes(
      encodeURIComponent('https://cdn.donmai.us/sample/ab/cd/sample-abcd1234.mp4')
    )
  );
});
