import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  parseListItem,
  parseDuration,
  upscaleThumb,
  parseSearch,
  parseNext,
  parseShelves,
  parseLyricsBrowseId,
} from '../src/renderer/js/services/ytm-parse.js';

const require = createRequire(import.meta.url);
const { parseSpotifyEmbed, classify } = require('../src/main/importers.js');

const nav = (pageType, browseId) => ({
  browseEndpoint: {
    browseId,
    browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } },
  },
});

const songItem = (videoId, { typeLabel } = {}) => ({
  musicResponsiveListItemRenderer: {
    thumbnail: {
      musicThumbnailRenderer: {
        thumbnail: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/abc=w60-h60-l90-rj', width: 60 }, { url: 'https://lh3.googleusercontent.com/abc=w120-h120-l90-rj', width: 120 }] },
      },
    },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Midnight City', navigationEndpoint: { watchEndpoint: { videoId } } }] } } },
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              ...(typeLabel ? [{ text: typeLabel }, { text: ' • ' }] : []),
              { text: 'M83', navigationEndpoint: nav('MUSIC_PAGE_TYPE_ARTIST', 'UC1') },
              { text: ' • ' },
              { text: 'Hurry Up, We’re Dreaming', navigationEndpoint: nav('MUSIC_PAGE_TYPE_ALBUM', 'MPREb_1') },
              { text: ' • ' },
              { text: '4:04' },
            ],
          },
        },
      },
    ],
    badges: [{ musicInlineBadgeRenderer: { icon: { iconType: 'MUSIC_EXPLICIT_BADGE' } } }],
    playlistItemData: { videoId },
  },
});

test('parseDuration and upscaleThumb', () => {
  assert.equal(parseDuration('3:45'), 225);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('1.2M plays'), 0);
  assert.equal(upscaleThumb('https://lh3.googleusercontent.com/abc=w60-h60-l90-rj'), 'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj');
  assert.equal(upscaleThumb('https://i.ytimg.com/vi/x/sddefault.jpg'), 'https://i.ytimg.com/vi/x/hqdefault.jpg');
});

test('parseListItem reads a song row from a filtered search', () => {
  const t = parseListItem(songItem('vid1').musicResponsiveListItemRenderer);
  assert.equal(t.id, 'ytm:vid1');
  assert.equal(t.title, 'Midnight City');
  assert.equal(t.artist, 'M83');
  assert.equal(t.album, 'Hurry Up, We’re Dreaming');
  assert.equal(t.albumId, 'MPREb_1');
  assert.equal(t.duration, 244);
  assert.equal(t.explicit, true);
  assert.equal(t.artwork, 'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj');
});

test('parseListItem skips the "Song" type label in unfiltered search', () => {
  const t = parseListItem(songItem('vid2', { typeLabel: 'Song' }).musicResponsiveListItemRenderer);
  assert.equal(t.artist, 'M83');
  assert.equal(t.duration, 244);
});

test('parseSearch walks nested shelves and dedupes', () => {
  const json = { contents: { tabs: [{ content: { sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [songItem('a'), songItem('b'), songItem('a')] } }] } } }] } };
  const r = parseSearch(json);
  assert.deepEqual(r.tracks.map((t) => t.ref.videoId), ['a', 'b']);
});

test('parseNext reads radio queue entries', () => {
  const json = {
    contents: [
      {
        playlistPanelVideoRenderer: {
          videoId: 'r1',
          title: { runs: [{ text: 'Wait' }] },
          longBylineText: { runs: [{ text: 'M83', navigationEndpoint: nav('MUSIC_PAGE_TYPE_ARTIST', 'UC1') }, { text: ' • ' }, { text: 'Hurry Up', navigationEndpoint: nav('MUSIC_PAGE_TYPE_ALBUM', 'MP1') }, { text: ' • ' }, { text: '2011' }] },
          lengthText: { runs: [{ text: '5:43' }] },
          thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/r1/sddefault.jpg', width: 640 }] },
        },
      },
    ],
  };
  const [t] = parseNext(json);
  assert.equal(t.title, 'Wait');
  assert.equal(t.artist, 'M83');
  assert.equal(t.album, 'Hurry Up');
  assert.equal(t.duration, 343);
});

test('parseShelves reads carousel cards', () => {
  const json = {
    x: [
      {
        musicCarouselShelfRenderer: {
          header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Quick picks' }] } } },
          contents: [
            songItem('q1'),
            {
              musicTwoRowItemRenderer: {
                title: { runs: [{ text: 'Chill Mix' }] },
                subtitle: { runs: [{ text: 'Playlist' }] },
                navigationEndpoint: nav('MUSIC_PAGE_TYPE_PLAYLIST', 'VLRDCL'),
                thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/z=w226-h226', width: 226 }] } } },
              },
            },
          ],
        },
      },
    ],
  };
  const [shelf] = parseShelves(json);
  assert.equal(shelf.title, 'Quick picks');
  assert.equal(shelf.items[0].kind, 'song');
  assert.equal(shelf.items[1].kind, 'playlist');
  assert.equal(shelf.items[1].browseId, 'VLRDCL');
});

test('parseLyricsBrowseId finds the lyrics tab', () => {
  const json = { tabs: [{ tabRenderer: { endpoint: { browseEndpoint: { browseId: 'FEmusic_up_next' } } } }, { tabRenderer: { endpoint: { browseEndpoint: { browseId: 'MPLYt_abc' } } } }] };
  assert.equal(parseLyricsBrowseId(json), 'MPLYt_abc');
});

test('parseSpotifyEmbed reads a playlist embed', () => {
  const data = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              type: 'playlist',
              name: 'Top Hits',
              subtitle: 'Spotify',
              coverArt: { sources: [{ url: 'https://i.scdn.co/image/cover', width: null }] },
              trackList: [
                { uri: 'spotify:track:abc', title: 'VOGUE', subtitle: 'Don Toliver, Tame Impala', duration: 187906, isExplicit: true },
                { uri: 'spotify:episode:zzz', title: 'Podcast', subtitle: 'x', duration: 1 },
              ],
            },
          },
        },
      },
    },
  };
  const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
  const r = parseSpotifyEmbed(html);
  assert.equal(r.title, 'Top Hits');
  assert.equal(r.tracks.length, 1);
  assert.deepEqual(r.tracks[0].artists, ['Don Toliver', 'Tame Impala']);
  assert.equal(r.tracks[0].duration, 188);
  assert.equal(r.tracks[0].ref.id, 'abc');
  assert.equal(parseSpotifyEmbed('<html></html>'), null);
});

test('classify recognises service links', () => {
  assert.deepEqual(classify('https://open.spotify.com/intl-de/playlist/37i9dQ?si=1'), { service: 'spotify', type: 'playlist', id: '37i9dQ' });
  assert.equal(classify('https://music.apple.com/us/album/x/1'), null);
  assert.deepEqual(classify('https://youtu.be/abc123'), { service: 'ytm', videoId: 'abc123', playlistId: null });
  assert.equal(classify('not a url'), null);
});

test('podcasts and episodes are recognised (for Hide podcasts on Home)', async () => {
  const { parseTwoRow, isSpoken } = await import('../src/renderer/js/services/ytm-parse.js');
  const nav = (pt) => ({ browseEndpoint: { browseId: 'X', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: pt } } } });
  const item = (pt, subtitle) => parseTwoRow({ title: { runs: [{ text: 'T' }] }, subtitle: { runs: [{ text: subtitle }] }, navigationEndpoint: nav(pt) });
  assert.equal(item('MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE', 'Show').kind, 'podcast');
  assert.equal(item('MUSIC_PAGE_TYPE_NON_MUSIC_AUDIO_TRACK_PAGE', 'Talk').kind, 'episode');
  assert.equal(item('MUSIC_PAGE_TYPE_ALBUM', 'Album • 2020').kind, 'album');
  assert.ok(isSpoken(item('MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE', 'Show')));
  assert.ok(isSpoken({ kind: 'playlist', subtitle: 'Episode • 12 min' }));
  assert.ok(!isSpoken({ kind: 'album', subtitle: 'Album • 2020' }));
});

test('nextContinuation finds the next page of Home', async () => {
  const { nextContinuation } = await import('../src/renderer/js/services/ytm-parse.js');
  assert.equal(nextContinuation({ contents: { sectionListRenderer: { continuations: [{ nextContinuationData: { continuation: 'TOKEN1' } }] } } }), 'TOKEN1');
  assert.equal(nextContinuation({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [{ musicCarouselShelfRenderer: {} }, { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOKEN2' } } } }] } }] }), 'TOKEN2');
  assert.equal(nextContinuation({ contents: {} }), null);
});
