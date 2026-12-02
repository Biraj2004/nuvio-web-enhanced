import assert from 'node:assert/strict';
import test from 'node:test';
import { airedEpisodes, applyWatchedEdits, expandWatchedIdentity, findWatched, shouldHideResume, watchedStatus } from '../src/lib/watchedState.ts';

const movie = { content_id: 'tt001', content_type: 'movie', title: 'Example', season: null, episode: null, watched_at: 100 };
const ep = (episode) => ({ ...movie, content_type: 'series', season: 1, episode });
const series = { content_type: 'series', ids: ['tt001', 'tmdb:42'] };

test('IMDb and TMDB aliases match only the expected media type and episode', () => {
  const legacy = { ...ep(1), content_id: '42' };
  assert.deepEqual(findWatched([movie, legacy, ep(2)], series, { season: 1, episode: 1 }), [legacy]);
  assert.equal(watchedStatus([legacy], series, [{ season: 1, episode: 1 }, { season: 1, episode: 2 }]), 'partial');
  assert.equal(watchedStatus([legacy, ep(2)], series, [{ season: 1, episode: 1 }, { season: 1, episode: 2 }]), 'watched');
});

test('a queued unmark survives a stale pull and affects only its exact row', () => {
  const rows = [movie, ep(1), ep(2)];
  assert.deepEqual(applyWatchedEdits(rows, [{ id: '1', kind: 'remove', rows: [ep(1)] }]), [movie, ep(2)]);
  assert.deepEqual(applyWatchedEdits(rows, [{ id: '1', kind: 'add', rows: [ep(1)] }]), rows);
});

test('a saved card using only the TMDB ID sees the linked IMDb record after reload', () => {
  const aliases = { 'movie:tmdb:42': 'tt001', 'movie:tt001': 'tmdb:42' };
  const linked = expandWatchedIdentity({ content_type: 'movie', ids: [42] }, aliases);
  assert.equal(watchedStatus([movie], linked), 'watched');
  const wrongType = expandWatchedIdentity({ content_type: 'series', ids: [42] }, aliases);
  assert.equal(watchedStatus([ep(1)], wrongType, [{ season: 1, episode: 1 }]), 'unwatched');
});

test('resume suppression preserves newer rewatches and ends on unmark', () => {
  const identity = { content_type: 'movie', ids: ['tt001'] };
  assert.equal(shouldHideResume([movie], identity, undefined, 99), true);
  assert.equal(shouldHideResume([movie], identity, undefined, 101), false);
  assert.equal(shouldHideResume([], identity, undefined, 99), false);
});

test('only dated, aired regular episodes enter a series operation', () => {
  const seasons = [
    { season_number: 0, episodes: [{ episode_number: 1, air_date: '2025-01-01' }] },
    { season_number: 1, episodes: [
      { episode_number: 1, air_date: '2025-01-01' },
      { episode_number: 2, air_date: null },
      { episode_number: 3, air_date: '2027-01-01' },
      { episode_number: 4, air_date: '2026-01-01' },
    ] },
  ];
  assert.deepEqual(airedEpisodes(seasons, '2026-01-01'), [{ season: 1, episode: 1 }, { season: 1, episode: 4 }]);
});
