import assert from 'node:assert/strict';
import test from 'node:test';
import { approvedMediaUrl, mediaRequestHeaders, isPublicMediaAddress, mediaSizeFromContentRange, torBoxDownloadEndpoint } from '../src/lib/mediaPolicy.ts';

test('media sources must match a configured HTTPS host', () => {
  const hosts = ['media.example.com'];
  assert.equal(approvedMediaUrl('https://cdn.media.example.com/video', hosts)?.hostname, 'cdn.media.example.com');
  assert.equal(approvedMediaUrl('https://media.example.com.other.test/video', hosts), null);
  assert.equal(approvedMediaUrl('http://media.example.com/video', hosts), null);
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
