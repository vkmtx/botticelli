import { describe, expect, it } from 'vitest';
import { extractRefs } from '../../src/sources/pinterest/extract.js';
import { fixture, img } from './helpers.js';

const pin = (over: Record<string, unknown> = {}) => ({
  type: 'pin',
  id: '123',
  images: { orig: img('x') },
  ...over,
});

describe('extractRefs', () => {
  it('finds every pin in a real related-pins response and skips the story module', () => {
    const { refs } = extractRefs(fixture('related-pin-feed.json'));
    expect(refs).toHaveLength(12);
    expect(refs.every((r) => r.source === 'pinterest')).toBe(true);
    expect(refs.every((r) => r.imageUrl.startsWith('https://i.pinimg.com/'))).toBe(true);
  });

  it('anonymous e1_ ids give a hashed key and no id or page url', () => {
    const { refs } = extractRefs(fixture('related-pin-feed.json'));
    for (const r of refs) {
      expect(r.key).toMatch(/^[0-9a-f]{16}$/);
      expect(r.id).toBeUndefined();
      expect(r.pageUrl).toBeUndefined();
    }
    expect(new Set(refs.map((r) => r.key)).size).toBe(12);
  });

  it('finds pins at any depth, whatever the wrapper keys are called', () => {
    const body = {
      a: { results: [{ module: { items: [{ id: '1', images: { orig: img('one') } }] } }] },
      b: [pin({ id: '2', images: { orig: img('two') } })],
    };
    expect(
      extractRefs(body)
        .refs.map((r) => r.id)
        .sort()
    ).toEqual(['1', '2']);
  });

  it('ignores promoted pins, non-pin objects and board image grids', () => {
    const body = [
      pin({ id: '1', is_promoted: true, images: { orig: img('ad') } }),
      { type: 'board', id: '2', images: { '170x': [img('cover')] } },
      { type: 'user', id: '3', images: { orig: img('avatar') } },
      pin({ id: '4', images: { orig: img('real') } }),
    ];
    expect(extractRefs(body).refs.map((r) => r.id)).toEqual(['4']);
  });

  it('the same image found twice is returned once', () => {
    const p = pin({ id: '9', images: { orig: img('dup') } });
    expect(extractRefs({ x: [p], y: { z: p } }).refs).toHaveLength(1);
  });

  // review minor 4
  it('does not descend into typed objects that are not pins', () => {
    const inner = { id: '77', images: { orig: img('inside-story') } };
    const body = [
      { type: 'story', id: 's1', pages: [{ blocks: [inner] }] },
      { type: 'board', id: 'b1', pins: [inner] },
      pin({ id: '5', images: { orig: img('outer') } }),
    ];
    expect(extractRefs(body).refs.map((r) => r.id)).toEqual(['5']);
  });

  it('still descends into untyped wrappers', () => {
    const body = { data: { results: [pin({ id: '8' })] } };
    expect(extractRefs(body).refs.map((r) => r.id)).toEqual(['8']);
  });

  it('counts raw items including promoted ones, duplicates and skipped typed objects', () => {
    const p = pin({ id: '1' });
    const body = [p, p, pin({ id: '2', is_promoted: true, images: { orig: img('ad') } }), { type: 'story', id: 's' }];
    const out = extractRefs(body);
    expect(out.refs).toHaveLength(1);
    expect(out.raw).toBe(4);
    expect(extractRefs([]).raw).toBe(0);
  });
});

describe('Ref mapping', () => {
  const one = (p: Record<string, unknown>) => extractRefs([p]).refs[0]!;

  it('numeric ids keep id, key and page url', () => {
    const r = one(pin({ id: '1128714725389331478' }));
    expect(r).toMatchObject({
      source: 'pinterest',
      key: '1128714725389331478',
      id: '1128714725389331478',
      pageUrl: 'https://www.pinterest.com/pin/1128714725389331478/',
    });
  });

  it('picks the largest image rendition', () => {
    const r = one(
      pin({
        images: {
          '236x': { url: 'https://i.pinimg.com/236x/a/b/c/s.jpg', width: 236, height: 300 },
          '736x': { url: 'https://i.pinimg.com/736x/a/b/c/m.jpg', width: 736, height: 900 },
        },
      })
    );
    expect(r.imageUrl).toBe('https://i.pinimg.com/736x/a/b/c/m.jpg');
    expect(r.width).toBe(736);
    expect(r.height).toBe(900);
  });

  it('flags originals that are only thumbnail-sized as lowRes', () => {
    const small = one(pin({ images: { orig: img('s', 236, 512) } }));
    expect(small.lowRes).toBe(true);
    const big = one(pin({ images: { orig: img('b', 1400, 1866) } }));
    expect('lowRes' in big).toBe(false);
    const unknown = one(pin({ images: { orig: { url: img('u').url } } }));
    expect('lowRes' in unknown).toBe(false);
  });

  it('maps text, origin, author, saves, date and board', () => {
    const r = one(
      pin({
        title: '  Onboarding   screens ',
        description: 'Nice flow',
        auto_alt_text: 'a phone',
        dominant_color: '#aabbcc',
        link: 'https://example.com/x',
        domain: 'example.com',
        pinner: { username: 'awsmd_com' },
        repin_count: 42,
        created_at: 'Mon, 02 Mar 2026 10:00:00 +0000',
        board: { name: 'App design', url: '/awsmd_com/app-design/' },
      })
    );
    expect(r).toMatchObject({
      title: 'Onboarding screens',
      description: 'Nice flow',
      altText: 'a phone',
      dominantColor: '#aabbcc',
      sourceLink: 'https://example.com/x',
      sourceDomain: 'example.com',
      author: 'awsmd_com',
      saves: 42,
      createdAt: '2026-03-02',
      collection: { name: 'App design', url: 'https://www.pinterest.com/awsmd_com/app-design/' },
    });
  });

  it('does not report "Uploaded by user" as a source domain', () => {
    expect(one(pin({ domain: 'Uploaded by user' })).sourceDomain).toBeUndefined();
  });

  it('tidies hashtag walls but keeps the prose and the first five tags', () => {
    const r = one(pin({ description: 'Calm UI #a #b #c #d #e #f #g #h' }));
    expect(r.description).toBe('Calm UI #a #b #c #d #e');
  });

  it('survives an unparseable created_at', () => {
    expect(one(pin({ created_at: 'not a date' })).createdAt).toBeUndefined();
  });

  describe('video', () => {
    it('story pins prefer the 720p MP4', () => {
      const r = one(
        pin({
          story_pin_data: {
            pages: [
              {
                blocks: [
                  {
                    video: {
                      video_list: {
                        V_HLSV3_MOBILE: { url: 'https://v1.pinimg.com/videos/mc/hls/aa/bb/cc/x.m3u8', width: 1080, height: 1350, duration: 5933 },
                        V_EXP3: { url: 'https://v1.pinimg.com/videos/mc/expMp4/aa/bb/cc/x_t1.mp4', width: 1080, height: 1350, duration: 5933 },
                        V_EXP7: { url: 'https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/x.mp4', width: 1080, height: 1350, duration: 5933 },
                      },
                    },
                  },
                ],
              },
            ],
          },
        })
      );
      expect(r.video?.url).toBe('https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/x.mp4');
      expect(r.video?.seconds).toBe(6);
      expect(r.video?.hls).toBe('https://v1.pinimg.com/videos/mc/hls/aa/bb/cc/x.m3u8');
    });

    it('HLS-only video pins get the matching 720p MP4', () => {
      const r = one(
        pin({ videos: { video_list: { V_HLSV4: { url: 'https://v1.pinimg.com/videos/mc/hls/13/62/b1/abc.m3u8', width: 800, height: 600, duration: 23656 } } } })
      );
      expect(r.video?.url).toBe('https://v1.pinimg.com/videos/mc/720p/13/62/b1/abc.mp4');
      expect(r.video?.hls).toBe('https://v1.pinimg.com/videos/mc/hls/13/62/b1/abc.m3u8');
    });

    it('iht HLS pins point at the 720w CMAF rendition', () => {
      const r = one(pin({ videos: { video_list: { V_HLSV4: { url: 'https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc.m3u8' } } } }));
      expect(r.video?.url).toBe('https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc_720w.cmfv');
    });

    it('streams without an MP4 rendition fall back to HLS', () => {
      const r = one(pin({ videos: { video_list: { V_HLSV4: { url: 'https://v1.pinimg.com/videos/v2/hls/b0/14/76/x_mobile.m3u8' } } } }));
      expect(r.video?.url).toBe('https://v1.pinimg.com/videos/v2/hls/b0/14/76/x_mobile.m3u8');
    });

    it('image pins have no video', () => {
      expect(one(pin()).video).toBeUndefined();
    });
  });
});
