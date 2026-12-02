import assert from 'node:assert/strict';
import test from 'node:test';
import { createRelayKey, openRelaySource, relayCookieName, relayTicketLifetime, sealRelaySource } from '../src/lib/relayTicket.ts';
import { deviceStorageKey, readDeviceList } from '../src/lib/deviceStorage.ts';

test('relay tickets require the issuing browser key and expire without exposing the source', () => {
  const { id, key } = createRelayKey();
  const source = 'https://cdn.example/media?token=account-secret';
  const now = 10_000;
  const ticket = sealRelaySource(source, key, now);
  assert.match(relayCookieName(id), /^nuvio_relay_/);
  assert.equal(relayCookieName('unexpected cookie'), null);
  assert.equal(ticket.includes('account-secret'), false);
  assert.equal(openRelaySource(ticket, key, now), source);
  assert.equal(openRelaySource(ticket, createRelayKey().key, now), null);
  assert.equal(openRelaySource(ticket.substring(0, ticket.length - 4), key, now), null);
  assert.equal(openRelaySource(ticket, key, now + relayTicketLifetime * 1000), null);
});

test('device cache keys separate accounts, guest and profile slots', () => {
  assert.equal(deviceStorageKey('progress', null, 1), null);
  assert.notEqual(deviceStorageKey('progress', 'alice:1', 1), deviceStorageKey('progress', 'bob:1', 1));
  assert.notEqual(deviceStorageKey('progress', 'alice:1', 1), deviceStorageKey('progress', 'alice:1', 2));
  assert.notEqual(deviceStorageKey('torbox', 'guest:1'), deviceStorageKey('torbox', 'alice:1'));
  assert.equal(deviceStorageKey('torbox', 'alice:1'), deviceStorageKey('torbox', 'alice:2'));
});

test('guest and other profiles never fall back to older unscoped add-ons', () => {
  const name = 'nuvio_addons';
  const accountKey = deviceStorageKey(name, 'alice:1', 1);
  const data = new Map([[name, '["legacy-private-addon"]'], [accountKey, '["account-addon"]']]);
  const storage = { getItem(key) { return data.get(key) ?? null; } };
  assert.deepEqual(readDeviceList(storage, accountKey), ['account-addon']);
  for (const scope of ['guest:1', 'bob:1', null]) {
    assert.equal(readDeviceList(storage, deviceStorageKey(name, scope, 1)), null);
  }
  assert.equal(readDeviceList(storage, deviceStorageKey(name, 'alice:2', 2)), null);
  assert.equal(data.has(name), true);
});
