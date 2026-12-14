// @ts-check
"use strict";
/*
 * streaming-sig.js — the TIDAL and Qobuz services' list reads, as the server's own browse calls them (Universe.cs
 * LoadTidal…, LoadQobuz…; dev/design/native-remote.md §19.12, 2.0.10-t13): the catalogue's strings (TypeDirectory),
 * every one a read that changes nothing, never sent before 2.0.10-t13. On the allowlist through methods.js, which takes
 * them in with its own.
 *
 *   (int offset, int count)                       TIDAL's lists, and Qobuz's own (My Qobuz)
 *   (int offset, int count, IList<string> genres) Qobuz's editorial lists, sent with no genre, as the browse sends them
 *   ()                                            TIDAL's moods and genres
 *   (long performerid)                            an artist's albums, its page (§19.14, 2.0.10-t15)
 *   (TidalMood | TidalGenre, int offset, int count)  a mood's playlists, a genre's lists (§19.16, 2.0.10-t17): the
 *                                                  mood or the genre the list sent, by reference, as GetAlbum's album
 */

const STREAM_SIG = Object.freeze({
  tidal: Object.freeze({
    newAlbums: "Sooloos.Broker.Api.Tidal::GetNewAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    recommendedAlbums: "Sooloos.Broker.Api.Tidal::GetRecommendedAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    topAlbums: "Sooloos.Broker.Api.Tidal::GetTopAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    mastersAlbums: "Sooloos.Broker.Api.Tidal::GetMastersAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    newPlaylists: "Sooloos.Broker.Api.Tidal::GetNewPlaylists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    recommendedPlaylists: "Sooloos.Broker.Api.Tidal::GetRecommendedPlaylists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    exclusivePlaylists: "Sooloos.Broker.Api.Tidal::GetExclusivePlaylists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    newTracks: "Sooloos.Broker.Api.Tidal::GetNewTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    recommendedTracks: "Sooloos.Broker.Api.Tidal::GetRecommendedTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    topTracks: "Sooloos.Broker.Api.Tidal::GetTopTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    risingAlbums: "Sooloos.Broker.Api.Tidal::GetRisingAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    risingTracks: "Sooloos.Broker.Api.Tidal::GetRisingTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    favoriteAlbums: "Sooloos.Broker.Api.Tidal::GetFavoriteAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    favoriteTracks: "Sooloos.Broker.Api.Tidal::GetFavoriteTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    favoriteArtists: "Sooloos.Broker.Api.Tidal::GetFavoriteArtists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.PerformerLite>>)",
    performerAlbums: "Sooloos.Broker.Api.Tidal::GetPerformerMainAlbumLites(long, Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.AlbumLite>>)",
    moods: "Sooloos.Broker.Api.Tidal::GetMoods(Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.TidalMood>>)",
    genres: "Sooloos.Broker.Api.Tidal::GetGenres(Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.TidalGenre>>)",
    moodPlaylists: "Sooloos.Broker.Api.Tidal::GetMoodPlaylists(Sooloos.Broker.Api.TidalMood, int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    genrePlaylists: "Sooloos.Broker.Api.Tidal::GetGenrePlaylists(Sooloos.Broker.Api.TidalGenre, int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    genreAlbums: "Sooloos.Broker.Api.Tidal::GetGenreAlbums(Sooloos.Broker.Api.TidalGenre, int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    genreTracks: "Sooloos.Broker.Api.Tidal::GetGenreTracks(Sooloos.Broker.Api.TidalGenre, int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
  }),
  qobuz: Object.freeze({
    newAlbums: "Sooloos.Broker.Api.Qobuz::GetNewAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    stillTrendingAlbums: "Sooloos.Broker.Api.Qobuz::GetStillTrendingAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    pressAwardsAlbums: "Sooloos.Broker.Api.Qobuz::GetPressAwardsAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    topAlbums: "Sooloos.Broker.Api.Qobuz::GetTopAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    newPlaylists: "Sooloos.Broker.Api.Qobuz::GetNewPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    focusPlaylists: "Sooloos.Broker.Api.Qobuz::GetFocusPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    listeningWithPlaylists: "Sooloos.Broker.Api.Qobuz::GetListeningWithPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    labelStoriesPlaylists: "Sooloos.Broker.Api.Qobuz::GetLabelStoriesPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    moodPlaylists: "Sooloos.Broker.Api.Qobuz::GetMoodPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    eventPlaylists: "Sooloos.Broker.Api.Qobuz::GetEventPlaylists(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    idealDiscographyAlbums: "Sooloos.Broker.Api.Qobuz::GetIdealDiscographyAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    qobuzissimesAlbums: "Sooloos.Broker.Api.Qobuz::GetQobuzissimesAlbums(int, int, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    myPlaylists: "Sooloos.Broker.Api.Qobuz::GetMyPlaylists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.Playlist>>)",
    favoriteAlbums: "Sooloos.Broker.Api.Qobuz::GetFavoriteAlbums(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.AlbumLite>>)",
    favoriteTracks: "Sooloos.Broker.Api.Qobuz::GetFavoriteTracks(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.TrackLite>>)",
    favoriteArtists: "Sooloos.Broker.Api.Qobuz::GetFavoriteArtists(int, int, Base.ResultCallback<Sooloos.Broker.Api.PartialList<Sooloos.Broker.Api.PerformerLite>>)",
    performerAlbums: "Sooloos.Broker.Api.Qobuz::GetPerformerMainAlbumLites(long, Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.AlbumLite>>)",
  }),
});

/** Every one of them. @type {string[]} */
const STREAM_READS = [...Object.values(STREAM_SIG.tidal), ...Object.values(STREAM_SIG.qobuz)];

module.exports = { STREAM_SIG, STREAM_READS };
