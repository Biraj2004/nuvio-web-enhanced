import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLibraryEdits, flushLibraryEdits, getLatestLibraryEdit, libraryIdentity, matchesLibraryItem } from '../src/lib/libraryState.ts';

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

test('cloud TMDB IDs match both the web ID and a prefixed numeric lookup without crossing media types', () => {
  const cloud = { ...movie, id: 'tmdb:7', imdbId: undefined, tmdbId: undefined };
  assert.equal(matchesLibraryItem(cloud, 7, 'movie'), true);
  assert.equal(matchesLibraryItem(movie, 'tmdb:7', 'movie'), true);
  assert.equal(matchesLibraryItem(cloud, 7, 'series'), false);
});

test('pending feedback tracks the newest action for the same title and media type', () => {
  const add = { id: 'add', kind: 'add', item: movie };
  const remove = { id: 'remove', kind: 'remove', item: movie };
  const other = { id: 'other', kind: 'add', item: series };
  assert.equal(getLatestLibraryEdit([add, remove, other], [7], 'movie'), remove);
  assert.equal(getLatestLibraryEdit([add, remove, other], [7], 'series'), other);
  assert.equal(getLatestLibraryEdit([add, other], [remake.id], 'movie'), undefined);
});

test('failed edits wait in title order while unrelated changes can sync', async () => {
  const queue = [
    { id: 'add', kind: 'add', item: movie },
    { id: 'remove', kind: 'remove', item: { ...movie, id: 'tmdb:7', imdbId: undefined } },
    { id: 'series', kind: 'add', item: series },
    { id: 'remake', kind: 'add', item: remake },
  ];
  const attempts = [];
  let active = true;
  const failed = await flushLibraryEdits(queue, () => active, async ({ id }) => {
    attempts.push(id);
    if (id === 'add') throw new Error('temporary failure');
    active = false;
  });
  assert.deepEqual(attempts, ['add', 'series']);
  assert.deepEqual(failed.map(({ id }) => id), ['add', 'remove']);
});
