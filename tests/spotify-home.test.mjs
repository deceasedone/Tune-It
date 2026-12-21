import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHomeJson, parseHomeDom, uriParts } from '../src/renderer/js/services/spotify-parse.js';

const img = (url, width = 300) => ({ url, width, height: width });

// The shape of the Spotify web player's signed-in "home" query.
const homeJson = {
  data: {
    home: {
      sectionContainer: {
        sections: {
          items: [
            {
              data: { __typename: 'HomeShortsSectionData' },
              sectionItems: {
                items: [
                  { uri: 'spotify:playlist:37i9dQZF1E39', content: { __typename: 'PlaylistResponseWrapper', data: { __typename: 'Playlist', name: 'Daily Mix 1', description: 'Arijit Singh, Pritam <b>and more</b>', images: { items: [{ sources: [img('s.jpg', 64), img('big.jpg', 640)] }] } } } },
                  { uri: 'spotify:collection:tracks', content: { __typename: 'LibraryPseudoPlaylistResponseWrapper', data: { name: 'Liked Songs' } } },
                ],
              },
            },
            {
              data: { __typename: 'HomeGenericSectionData', title: { transformedLabel: 'Made For You' } },
              sectionItems: {
                items: [
                  { uri: 'spotify:playlist:37i9dQZEVXcDW', content: { __typename: 'PlaylistResponseWrapper', data: { name: 'Discover Weekly', description: '', ownerV2: { data: { name: 'Spotify' } }, images: { items: [{ sources: [img('dw.jpg')] }] } } } },
                  { uri: 'spotify:album:0Rkv5iqj', content: { __typename: 'AlbumResponseWrapper', data: { name: 'Aashiqui 2', artists: { items: [{ profile: { name: 'Mithoon' } }, { profile: { name: 'Ankit Tiwari' } }] }, coverArt: { sources: [img('a2.jpg')] } } } },
                  { uri: 'spotify:artist:1wRPtKGf', content: { __typename: 'ArtistResponseWrapper', data: { profile: { name: 'Pritam' }, visuals: { avatarImage: { sources: [img('pritam.jpg')] } } } } },
                  { uri: 'spotify:episode:xyz', content: { __typename: 'EpisodeOrChapterResponseWrapper', data: { name: 'A podcast episode' } } },
                  { uri: 'spotify:album:0Rkv5iqj', content: { __typename: 'AlbumResponseWrapper', data: { name: 'Aashiqui 2 again' } } },
                ],
              },
            },
            {
              data: { __typename: 'HomeGenericSectionData', title: { transformedLabel: 'Recommended songs' } },
              sectionItems: {
                items: [
                  { uri: 'spotify:track:3PTHd4Ey', content: { __typename: 'TrackResponseWrapper', data: { name: 'Tum Hi Ho', artists: { items: [{ profile: { name: 'Arijit Singh' } }] }, albumOfTrack: { name: 'Aashiqui 2', coverArt: { sources: [img('th.jpg')] } }, duration: { totalMilliseconds: 262000 } } } },
                ],
              },
            },
            { data: { __typename: 'HomeGenericSectionData', title: { transformedLabel: 'Podcasts only' } }, sectionItems: { items: [{ uri: 'spotify:show:abc', content: { data: { name: 'Show' } } }] } },
          ],
        },
      },
    },
  },
};

test('uriParts reads Spotify ids', () => {
  assert.deepEqual(uriParts('spotify:playlist:37i9dQ'), { type: 'playlist', id: '37i9dQ' });
  assert.deepEqual(uriParts('spotify:collection'), { type: 'collection', id: '' });
  assert.equal(uriParts('https://open.spotify.com/x'), null);
});

test('parseHomeJson turns Spotify Home into shelves Tune it can open', () => {
  const shelves = parseHomeJson(homeJson);
  assert.deepEqual(shelves.map((s) => s.title), ['Your Spotify shortcuts', 'Made For You', 'Recommended songs']);
  assert.ok(shelves.every((s) => s.source === 'spotify'));

  const [mix] = shelves[0].items;
  assert.equal(shelves[0].items.length, 1, 'Liked Songs is left out');
  assert.equal(mix.kind, 'playlist');
  assert.equal(mix.id, '37i9dQZF1E39');
  assert.equal(mix.subtitle, 'Arijit Singh, Pritam and more');
  assert.equal(mix.artwork, 'big.jpg', 'the largest image wins');

  const made = shelves[1].items;
  assert.deepEqual(made.map((i) => i.kind), ['playlist', 'album', 'artist'], 'episodes and repeats are dropped');
  assert.equal(made[0].subtitle, 'Spotify', 'owner when there is no description');
  assert.equal(made[1].subtitle, 'Mithoon, Ankit Tiwari');
  assert.equal(made[2].round, true);
  assert.equal(made[2].artwork, 'pritam.jpg');

  const song = shelves[2].items[0];
  assert.equal(song.kind, 'song');
  assert.deepEqual(song.track, {
    id: 'spotify:3PTHd4Ey',
    source: 'spotify',
    title: 'Tum Hi Ho',
    artist: 'Arijit Singh',
    artists: ['Arijit Singh'],
    album: 'Aashiqui 2',
    duration: 262,
    artwork: 'th.jpg',
    explicit: false,
    ref: { uri: 'spotify:track:3PTHd4Ey', id: '3PTHd4Ey' },
  });
});

test('parseHomeJson copes with missing or odd data', () => {
  assert.deepEqual(parseHomeJson(null), []);
  assert.deepEqual(parseHomeJson({ data: {} }), []);
  assert.deepEqual(parseHomeJson({ data: { home: { sectionContainer: { sections: { items: [null, {}, { data: null }] } } } } }), []);
});

test('parseHomeDom reads the rows shown on the Spotify page', () => {
  const shelves = parseHomeDom([
    {
      title: 'Trending songs',
      items: [
        { uri: 'spotify:track:3PTHd4Ey', title: 'Vailiyaan de Sardaar', subtitle: 'Diljit Dosanjh, Raftaar', image: 't.jpg' },
        { uri: 'spotify:track:3PTHd4Ey', title: 'Duplicate', subtitle: '', image: '' },
      ],
    },
    { title: 'Popular artists', items: [{ uri: 'spotify:artist:1wRP', title: 'Pritam', subtitle: 'Artist', image: 'p.jpg' }] },
    { title: '', items: [{ uri: 'spotify:album:x', title: 'No title row', subtitle: '', image: '' }] },
    { title: 'Episodes', items: [{ uri: 'spotify:episode:e', title: 'Ep', subtitle: '', image: '' }] },
  ]);
  assert.deepEqual(shelves.map((s) => s.title), ['Trending songs', 'Popular artists']);
  assert.equal(shelves[0].items.length, 1);
  assert.deepEqual(shelves[0].items[0].track.artists, ['Diljit Dosanjh', 'Raftaar']);
  assert.equal(shelves[1].items[0].kind, 'artist');
});

test('trackFromRow turns a Spotify search row into a track', async () => {
  const { trackFromRow } = await import('../src/renderer/js/services/spotify-parse.js');
  const t = trackFromRow({ id: '1awtp7rf', title: 'Darkhaast', artists: ['Mithoon', 'Arijit Singh'], album: 'Shivaay', duration: 374, image: 'https://i.scdn.co/image/ab67616d00004851e7fe' });
  assert.equal(t.id, 'spotify:1awtp7rf');
  assert.equal(t.source, 'spotify');
  assert.equal(t.artist, 'Mithoon, Arijit Singh');
  assert.equal(t.album, 'Shivaay');
  assert.equal(t.duration, 374);
  assert.equal(t.artwork, 'https://i.scdn.co/image/ab67616d00001e02e7fe', 'the 300px cover');
  assert.deepEqual(t.ref, { uri: 'spotify:track:1awtp7rf', id: '1awtp7rf' });
  assert.equal(trackFromRow({ id: '', title: 'x' }), null);
});
