import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLibraryEdits, libraryIdentity, matchesLibraryItem } from '../src/lib/libraryState.ts';

const movie = { id: 'tt001', tmdbId: 7, title: 'Shared title', type: 'movie', category: 'movie', addedAt: 1 };
const series = { ...movie, id: 'tt002', type: 'series', category: 'series' };
const remake = { ...movie, id: 'tt003', tmdbId: 8 };

test('titles and numeric identifiers can overlap across media without merging', () => {
  assert.notEqual(libraryIdentity(movie), libraryIdentity(remake));
  assert.equal(matchesLibraryItem(movie, 7, 'series'), false);
  assert.deepEqual(applyLibraryEdits([movie, series, remake], [], {}), [movie, series, remake]);
});

test('pending removal survives a stale pull and category edits cannot recreate it', () => {
  const edits = [{ kind: 'remove', item: movie }];
  assert.deepEqual(applyLibraryEdits([movie, series], edits, { [libraryIdentity(movie)]: 'anime' }), [series]);
  assert.deepEqual(applyLibraryEdits([], [], { [libraryIdentity(movie)]: 'anime' }), []);
});

test('pending adds are visible across reloads and repeated adds stay idempotent', () => {
  const pending = [{ kind: 'add', item: movie }, { kind: 'add', item: movie }];
  const items = applyLibraryEdits([], pending, { [libraryIdentity(movie)]: 'anime' });
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'movie');
  assert.equal(items[0].category, 'anime');
});
