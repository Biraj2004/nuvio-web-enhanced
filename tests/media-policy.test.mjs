import assert from 'node:assert/strict';
import test from 'node:test';
import { approvedMediaUrl, isRelayMediaType, mediaRequestHeaders, isPublicMediaAddress, mediaSizeFromContentRange, resolvableSourceUrl, torBoxDownloadEndpoint } from '../src/lib/mediaPolicy.ts';

test('the media relay preserves video, audio, raster images and captions while rejecting active documents', () => {
  for (const type of ['video/mp4', 'audio/aac', 'IMAGE/AVIF; charset=utf-8', 'image/png', 'text/vtt', 'application/dash+xml']) {
    assert.equal(isRelayMediaType(type), true, type);
  }
  for (const type of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/mp4-other']) {
    assert.equal(isRelayMediaType(type), false, type);
  }
});

test('media sources must match a configured HTTPS host', () => {
  const hosts = ['media.example.com'];
  assert.equal(approvedMediaUrl('https://cdn.media.example.com/video', hosts)?.hostname, 'cdn.media.example.com');
  assert.equal(approvedMediaUrl('https://media.example.com.other.test/video', hosts), null);
  assert.equal(approvedMediaUrl('http://media.example.com/video', hosts), null);
});

test('resolvableSourceUrl allows public addon URLs while rejecting loopback, private domains, and IP literals', () => {
  assert.equal(resolvableSourceUrl('https://torrentio.strem.fun/resolve/torbox/abc')?.hostname, 'torrentio.strem.fun');
  assert.equal(resolvableSourceUrl('http://hdhub.thevolecitor.qzz.io/tb/play?id=1', { allowHttp: true })?.protocol, 'http:');
  assert.equal(resolvableSourceUrl('http://hdhub.thevolecitor.qzz.io/tb/play?id=1', { allowHttp: false }), null);
  assert.equal(resolvableSourceUrl('https://127.0.0.1/stream', { allowHttp: true }), null);
  assert.equal(resolvableSourceUrl('http://localhost:3000/stream', { allowHttp: true }), null);
  assert.equal(resolvableSourceUrl('https://metadata.internal/latest', { allowHttp: true }), null);
  assert.equal(resolvableSourceUrl('https://user:pass@cdn.example/video', { allowHttp: true }), null);
});

test('credential headers are never forwarded by the relay', () => {
  assert.deepEqual(mediaRequestHeaders({ Authorization: 'private', Cookie: 'private', Referer: 'https://example.com' }), {
    referer: 'https://example.com',
  });
});

test('only public addresses are eligible for the media relay', () => {
  assert.equal(isPublicMediaAddress('127.0.0.1'), false);
  assert.equal(isPublicMediaAddress('::1'), false);
  assert.equal(isPublicMediaAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicMediaAddress('1.1.1.1'), true);
  assert.equal(isPublicMediaAddress('2606:4700:4700::1111'), true);
});

test('TorBox download tickets use a byte probe and unrelated API routes do not', () => {
  assert.equal(torBoxDownloadEndpoint(new URL('https://api.torbox.app/v1/api/webdl/requestdl?redirect=true')), true);
  assert.equal(torBoxDownloadEndpoint(new URL('https://api.torbox.app/v1/api/user/me')), false);
  assert.equal(mediaSizeFromContentRange('bytes 0-0/3680000000'), '3680000000');
  assert.equal(mediaSizeFromContentRange('bytes 0-0/*'), null);
});
