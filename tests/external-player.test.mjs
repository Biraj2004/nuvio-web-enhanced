import assert from 'node:assert/strict';
import test from 'node:test';
import { buildM3UContent, buildMpvCommandLine, buildPlayerArguments, buildPlayerProtocolUrl, buildWindowedMpvArguments, extractDirectStreamUrl, getExternalStreamLink, openConfiguredExternalPlayer, prepareExternalPlayerHandoff } from '../src/lib/externalPlayer.ts';

const source = 'https://media.example/video.mp4?signature=a%2Bb%2520c';
const relay = '/api/streamProxy?' + new URLSearchParams({ url: source });
const ticket = 'https://api.torbox.app/v1/api/torrents/requestdl?token=test-account-key&torrent_id=1';

test('stream links preserve signed media and separate account tickets from link targets', () => {
  assert.deepEqual(getExternalStreamLink(relay), { kind: 'direct', url: source });
  assert.deepEqual(getExternalStreamLink('/api/streamProxy?' + new URLSearchParams({ url: ticket })), { kind: 'ticket', url: ticket });
  assert.equal(extractDirectStreamUrl(ticket), '');
  assert.equal(extractDirectStreamUrl('https://api.torbox.app/v1/api/torrents/requestdl?redirect=true'), '');
  assert.equal(getExternalStreamLink('https://test-user:test-secret@media.example/video'), null);
  assert.equal(getExternalStreamLink('javascript:alert(1)'), null);
});
const meta = {
  url: relay, title: 'A title\n#EXTVLCOPT:test', currentTime: 12.8,
  subtitleUrl: 'https://sub.example/English%20CC.vtt',
  requestHeaders: { 'User-Agent': 'Nuvio test', Referer: 'https://media.example/', Origin: 'https://media.example', Cookie: 'private' },
};

test('handoff preserves the exact signed upstream URL', () => {
  assert.equal(extractDirectStreamUrl(relay), source);
  assert.equal(buildPlayerProtocolUrl('mpv', { url: 'blob:https://nuvio.example/id' }), '');
  assert.equal(extractDirectStreamUrl('https://api.torbox.app/v1/api/webdl/requestdl?token=private'), '');
});

test('the browser is muted and paused before handoff and a live position of zero wins', () => {
  const browserPlayer = {
    currentTime: 0,
    muted: false,
    pause() {
      assert.equal(this.muted, true);
      this.currentTime = 1;
    },
  };
  assert.deepEqual(prepareExternalPlayerHandoff(meta, browserPlayer), { ...meta, currentTime: 0 });
  assert.equal(browserPlayer.currentTime, 1);
  assert.deepEqual(prepareExternalPlayerHandoff(meta, null), meta);
});

test('mpv arguments include title, resume, captions and supported provider headers', () => {
  const args = buildPlayerArguments('mpv', meta);
  assert.ok(args.includes('--start=12'));
  assert.ok(args.includes('--sub-file=https://sub.example/English%20CC.vtt'));
  assert.ok(args.includes('--referrer=https://media.example/'));
  assert.ok(args.includes('--http-header-fields-append=Origin: https://media.example'));
  assert.ok(args.every(arg => !arg.includes('private') && !arg.includes('\n')));
  assert.deepEqual(args.slice(-2), ['--', source]);
});

test('VLC playlist keeps its supported request context and cannot inject playlist lines', () => {
  const playlist = buildM3UContent(meta);
  assert.match(playlist, /#EXTVLCOPT:start-time=12/);
  assert.match(playlist, /#EXTVLCOPT:http-user-agent=Nuvio test/);
  assert.match(playlist, /#EXTVLCOPT:input-slave=https:\/\/sub.example\/English%20CC.vtt/);
  assert.doesNotMatch(playlist, /^#EXTVLCOPT:test/m);
  assert.equal(playlist.trimEnd().split('\n').at(-1), source);
  const args = buildPlayerArguments('vlc', meta);
  assert.equal(args[0], source);
  assert.ok(args.includes(':http-referrer=https://media.example/'));
});

test('the local launcher opens an mpv window immediately with exactly one media input', () => {
  const args = buildWindowedMpvArguments(meta);
  assert.ok(args.includes('--force-window=immediate'));
  assert.ok(args.includes('--idle=yes'));
  assert.equal(args.filter(arg => arg === source).length, 1);
  assert.deepEqual(args.slice(-2), ['--', source]);
});

test('hosted Windows launches neither mpv nor VLC through a raw custom protocol', async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Windows' }));
  const previousWindow = globalThis.window;
  const navTarget = { href: '', origin: 'https://nuvio.example' };
  globalThis.window = { location: navTarget };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  for (const player of ['mpv', 'vlc']) {
    assert.equal(buildPlayerProtocolUrl(player, { url: source }), '');
    const result = await openConfiguredExternalPlayer(player, meta);
    assert.equal(result.success, false);
    assert.match(result.message, /local launcher/i);
  }
  assert.equal(navTarget.href, '');

  const cmd = buildMpvCommandLine(meta);
  assert.ok(cmd.includes('--force-media-title='));
  assert.ok(cmd.includes('--start=12'));
  assert.ok(cmd.includes('--sub-file='));
  assert.ok(cmd.includes(source));
  assert.ok(!cmd.includes('private'));
});

test('the same-origin Windows launcher receives the intact stream for mpv and VLC', async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Windows' }));
  Object.defineProperty(globalThis, 'location', {
    configurable: true, value: { protocol: 'http:', hostname: '127.0.0.1' },
  });
  t.after(() => { delete globalThis.location; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response());
  for (const player of ['mpv', 'vlc']) {
    const result = await openConfiguredExternalPlayer(player, meta);
    assert.equal(result.delivery, 'native');
    const [path, options] = fetch.mock.calls.at(-1).arguments;
    const body = JSON.parse(options.body);
    assert.equal(path, '/api/externalPlayer');
    assert.equal(body.player, player);
    assert.equal(body.url, source);
    assert.equal(body.currentTime, 12.8);
    assert.equal(body.subtitleUrl, meta.subtitleUrl);
    assert.equal(body.requestHeaders.referer, meta.requestHeaders.Referer);
    assert.equal(body.requestHeaders.Cookie, undefined);
  }
});

test('hosted MPV handoff sends only stream, title and seek time and waits for native acknowledgement', async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Windows' }));
  const origin = 'https://nuvio-web-enhanced-rho.vercel.app';
  const previousWindow = globalThis.window;
  const page = new EventTarget();
  page.location = { origin };
  const post = t.mock.method(page, 'dispatchEvent');
  page.postMessage = (data, targetOrigin) => {
    const reply = (replyOrigin, id, success) => {
      const event = new MessageEvent('message', {
        origin: replyOrigin, data: { type: 'nuvio:mpv-result', id, success },
      });
      Object.defineProperty(event, 'source', { value: page });
      post.call(page, event);
    };
    assert.equal(targetOrigin, origin);
    assert.deepEqual({ ...data, id: typeof data.id }, {
      type: 'nuvio:open-mpv', id: 'string', url: source, time: 12, title: 'A title #EXTVLCOPT:test',
    });
    reply('https://other.example', data.id, false);
    reply(origin, 'other-request', false);
    queueMicrotask(() => reply(origin, data.id, true));
  };
  globalThis.window = page;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  const result = await openConfiguredExternalPlayer('mpv', meta);
  assert.equal(result.delivery, 'native');
  assert.equal(post.mock.callCount(), 3);
});
