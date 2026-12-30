/* ============================================================================
 * ns3 Amazon Music
 * Amazon Music streaming provider for the ns3 app.
 * Author: Issan Naik
 *
 * Uses the unofficial Amazon Music API (https://github.com/AmineSoukara/amazon-music)
 * for search, metadata, lyrics and stream URLs.
 *
 * One file, no imports/requires: the extension runtime loads this script as-is.
 * ==========================================================================*/

var EXT_ID = "ns3-amazon-music";
var EXT_NAME = "ns3 Amazon Music";
var DEFAULT_API_BASE = "https://amz.dezalty.com";

var settings = {};
var searchCache = {};
var trackCache = {};
var albumCache = {};
var artistCache = {};
var playlistCache = {};
var lyricsCache = {};
var SEARCH_CACHE_MAX = 40;
var TRACK_CACHE_MAX = 200;
var ALBUM_CACHE_MAX = 100;
var LYRICS_CACHE_MAX = 100;

function trimCache(map, maxEntries) {
  var keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  var excess = keys.length - maxEntries;
  for (var i = 0; i < excess; i++) delete map[keys[i]];
}

/* ----------------------------------------------------------------------------
 * Amazon Music API transport
 * --------------------------------------------------------------------------*/

function apiBase() {
  var b = String(settings.apiBaseUrl || DEFAULT_API_BASE);
  b = b.replace(/\/$/, "");
  if (!/^https?:\/\//i.test(b)) b = "https://" + b;
  return b;
}

function apiGet(route, params) {
  var url = apiBase() + "/" + String(route || "").replace(/^\//, "");
  var qs = [];
  if (params) {
    for (var key in params) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        qs.push(encodeURIComponent(String(key)) + "=" + encodeURIComponent(String(params[key])));
      }
    }
    if (qs.length) url += "?" + qs.join("&");
  }
  var headers = {
    "Accept": "application/json",
    "Authorization": "Bearer " + (settings.accessToken || ""),
    "User-Agent": EXT_NAME + "/1.0"
  };
  var response = http.get(url, headers);
  if (!response || !response.ok) {
    throw new Error("API request failed: " + route + " HTTP " + (response ? response.statusCode : "?"));
  }
  return JSON.parse(response.body || "{}");
}

/* The API wraps responses as { success, data }. Return `data` when present. */
function apiData(route, params) {
  var result = apiGet(route, params);
  if (result && result.data !== undefined && result.data !== null) return result.data;
  return result;
}

/* ============================================================================
 * Small utilities
 * ==========================================================================*/

function firstOf(list) {
  return list && list.length ? list[0] : null;
}

function textOf(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.simpleText) return node.simpleText;
  if (node.runs && node.runs.length) {
    var out = "";
    for (var i = 0; i < node.runs.length; i++) out += node.runs[i].text || "";
    return out;
  }
  return "";
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) walk(node[i], visit);
    return;
  }
  visit(node);
  for (var key in node) {
    if (Object.prototype.hasOwnProperty.call(node, key)) walk(node[key], visit);
  }
}

function findAll(node, key) {
  var out = [];
  walk(node, function (obj) {
    if (obj[key] !== undefined && obj[key] !== null) out.push(obj[key]);
  });
  return out;
}

function pickThumbnail(node) {
  var best = "";
  var bestWidth = -1;
  walk(node, function (obj) {
    if (!obj.thumbnails || !obj.thumbnails.length) return;
    for (var i = 0; i < obj.thumbnails.length; i++) {
      var t = obj.thumbnails[i];
      if (!t || !t.url) continue;
      var w = typeof t.width === "number" ? t.width : 0;
      if (w >= bestWidth) {
        bestWidth = w;
        best = t.url;
      }
    }
  });
  return best;
}

function parseDurationMs(value) {
  if (!value && value !== 0) return 0;
  var v = parseInt(value, 10);
  if (!isNaN(v)) {
    // Amazon sometimes returns seconds, sometimes ms. Heuristic: > 100000 = ms.
    return v > 100000 ? v : v * 1000;
  }
  var m = String(value).match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!m) return 0;
  if (m[3] !== undefined) {
    return ((parseInt(m[1], 10) * 3600) + (parseInt(m[2], 10) * 60) + parseInt(m[3], 10)) * 1000;
  }
  return ((parseInt(m[1], 10) * 60) + parseInt(m[2], 10)) * 1000;
}

function sanitizeFilename(name) {
  try {
    if (typeof gobackend !== "undefined" && gobackend && gobackend.sanitizeFilename) {
      return gobackend.sanitizeFilename(name);
    }
  } catch (e) {}
  return String(name || "audio")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "audio";
}

function toTrack(item) {
  return {
    id: item.id,
    name: item.name || "",
    artists: item.artists || "",
    album_name: item.album_name || "",
    duration_ms: item.duration_ms || 0,
    images: item.images || ""
  };
}

/* ============================================================================
 * Lifecycle
 * ==========================================================================*/

function initialize(config) {
  settings = config || {};
  if (settings.debug) {
    log.info(EXT_NAME + " initialized");
  }
  return true;
}

function cleanup() {
  searchCache = {};
  trackCache = {};
  albumCache = {};
  artistCache = {};
  playlistCache = {};
  lyricsCache = {};
  if (settings.debug) log.info(EXT_NAME + " cleanup");
}

function clearCache() {
  searchCache = {};
  trackCache = {};
  albumCache = {};
  artistCache = {};
  playlistCache = {};
  lyricsCache = {};
  return { success: true, message: "Cache cleared" };
}

/* ============================================================================
 * Track
 * ==========================================================================*/

function getTrack(trackId) {
  if (!trackId) return null;
  if (trackCache[trackId]) return trackCache[trackId];

  var track = {
    id: trackId,
    name: "",
    artists: "",
    album_name: "",
    duration_ms: 0,
    images: ""
  };

  try {
    var data = apiData("track", { id: trackId }) || {};
    track.name = data.title || "";
    if (data.artist && data.artist.name) track.artists = data.artist.name;
    if (data.album && data.album.title) track.album_name = data.album.title;
    if (data.duration_ms || data.duration) {
      track.duration_ms = parseDurationMs(data.duration_ms || data.duration);
    }
    if (data.image) track.images = data.image;
    if (data.artists && Array.isArray(data.artists) && data.artists.length) {
      track.artists = data.artists.map(function (a) { return a && a.name ? a.name : ""; }).filter(Boolean).join(", ");
    }
  } catch (e) {
    if (settings.debug) log.debug("getTrack failed: " + e);
  }

  if (!track.name) track.name = "Amazon track " + trackId;
  trackCache[trackId] = track;
  trimCache(trackCache, TRACK_CACHE_MAX);
  return track;
}

/* ============================================================================
 * Search
 * ==========================================================================*/

function searchTracks(query) {
  query = String(query || "").trim();
  if (!query) return [];
  var key = query.toLowerCase();
  var cached = searchCache[key];
  if (cached) return cached.items;

  var items = [];
  try {
    var data = apiData("search", { query: query, type: "track", max_results: 25 });
    if (!Array.isArray(data)) data = data ? [data] : [];
    for (var i = 0; i < data.length; i++) {
      var t = data[i];
      if (!t || !t.id) continue;
      items.push(toTrack({
        id: t.id,
        name: t.title || "",
        artists: (t.artist && t.artist.name) || "",
        album_name: (t.album && t.album.title) || "",
        duration_ms: parseDurationMs(t.duration_ms || t.duration),
        images: t.image || ""
      }));
    }
  } catch (e) {
    if (settings.debug) log.debug("search failed: " + e);
  }

  searchCache[key] = { items: items };
  trimCache(searchCache, SEARCH_CACHE_MAX);
  return items;
}

function customSearch(query, options) {
  var items = searchTracks(query);
  var limit = options && options.limit ? options.limit : 0;
  var out = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    out.push({
      id: item.id,
      name: item.name,
      artists: item.artists,
      album_name: item.album_name,
      duration_ms: item.duration_ms,
      cover_url: item.images,
      images: item.images,
      item_type: "track"
    });
  }

  if (limit && out.length > limit) out = out.slice(0, limit);
  return out;
}

/* ============================================================================
 * Home feed
 * ==========================================================================*/

function formatFeedItem(item) {
  if (!item || !item.id) return null;
  return {
    id: item.id,
    name: item.name || "",
    artists: item.artists || "",
    album_name: item.album_name || "",
    duration_ms: item.duration_ms || 0,
    cover_url: item.images || "",
    images: item.images || "",
    item_type: "track"
  };
}

function getHomeFeed(forceRefresh) {
  if (forceRefresh) searchCache = {};
  var shelvesOut = [];
  try {
    var queries = ["top songs", "popular music"];
    for (var q = 0; q < queries.length && shelvesOut.length < 2; q++) {
      try {
        var results = searchTracks(queries[q]);
        var formatted = [];
        for (var i = 0; i < results.length; i++) {
          var f = formatFeedItem(results[i]);
          if (f) formatted.push(f);
        }
        if (formatted.length) {
          shelvesOut.push({
            title: queries[q],
            layout: "list",
            items: formatted
          });
        }
      } catch (eq) {
        if (settings.debug) log.debug("home shelf skipped: " + eq);
      }
    }
  } catch (e) {
    log.warn("getHomeFeed failed: " + e);
  }
  return { shelves: shelvesOut };
}

/* ============================================================================
 * Album / Artist / Playlist
 * ==========================================================================*/

function getAlbum(albumId) {
  if (!albumId) return null;
  if (albumCache[albumId]) return albumCache[albumId];

  var out = null;
  try {
    var data = apiData("album", { id: albumId }) || {};
    var rawTracks = data.tracks || [];
    var tracks = [];
    for (var i = 0; i < rawTracks.length; i++) {
      var t = rawTracks[i];
      if (!t || !t.id) continue;
      tracks.push(toTrack({
        id: t.id,
        name: t.title || "",
        artists: (t.artist && t.artist.name) || (data.artist && data.artist.name) || "",
        album_name: data.title || "",
        duration_ms: parseDurationMs(t.duration_ms || t.duration),
        images: t.image || data.image || ""
      }));
    }
    var artists = (data.artist && data.artist.name) || "";
    var image = data.image || "";
    out = {
      id: albumId,
      name: data.title || "",
      artists: artists,
      release_date: data.release_date || "",
      total_tracks: tracks.length,
      images: image,
      cover_url: image,
      album_type: "album",
      tracks: tracks,
      provider_id: EXT_ID
    };
  } catch (e) {
    if (settings.debug) log.debug("getAlbum failed: " + e);
  }

  if (out) {
    albumCache[albumId] = out;
    trimCache(albumCache, ALBUM_CACHE_MAX);
  }
  return out;
}

function getArtist(artistId) {
  if (!artistId) return null;
  if (artistCache[artistId]) return artistCache[artistId];

  var out = null;
  try {
    var data = apiData("artist", { id: artistId }) || {};
    var name = data.name || "";
    var image = data.image || "";
    var albums = [];
    var rawAlbums = data.albums || data.discography || [];
    for (var i = 0; i < rawAlbums.length; i++) {
      var a = rawAlbums[i];
      if (!a || !a.id) continue;
      albums.push({
        id: a.id,
        name: a.title || a.name || "",
        artists: name,
        cover_url: a.image || image || "",
        images: a.image || image || "",
        release_date: a.release_date || "",
        total_tracks: a.total_tracks || 0,
        album_type: "album",
        provider_id: EXT_ID
      });
    }
    out = {
      id: artistId,
      name: name,
      image_url: image,
      images: image,
      albums: albums,
      provider_id: EXT_ID
    };
  } catch (e) {
    if (settings.debug) log.debug("getArtist failed: " + e);
  }

  if (out) {
    artistCache[artistId] = out;
    trimCache(artistCache, ALBUM_CACHE_MAX);
  }
  return out;
}

function getPlaylist(playlistId) {
  if (!playlistId) return null;
  if (playlistCache[playlistId]) return playlistCache[playlistId];

  var out = null;
  try {
    var data = apiData("playlist", { id: playlistId }) || {};
    // Community playlists wrap data under `playlist`.
    var meta = data.playlist || data;
    var rawTracks = meta.tracks || [];
    var tracks = [];
    for (var i = 0; i < rawTracks.length; i++) {
      var t = rawTracks[i];
      if (!t || !t.id) continue;
      tracks.push(toTrack({
        id: t.id,
        name: t.title || "",
        artists: (t.artist && t.artist.name) || "",
        album_name: meta.title || "",
        duration_ms: parseDurationMs(t.duration_ms || t.duration),
        images: t.image || meta.image || ""
      }));
    }
    var images = meta.image || "";
    out = {
      id: playlistId,
      name: meta.title || "",
      owner: (meta.curated_by || meta.creator || ""),
      cover_url: images,
      images: images,
      total_tracks: tracks.length,
      tracks: tracks,
      provider_id: EXT_ID
    };
  } catch (e) {
    if (settings.debug) log.debug("getPlaylist failed: " + e);
  }

  if (out) {
    playlistCache[playlistId] = out;
    trimCache(playlistCache, ALBUM_CACHE_MAX);
  }
  return out;
}

/* ============================================================================
 * Lyrics
 * ==========================================================================*/

function getLyrics(trackId) {
  if (!trackId) return { success: false, lyrics: "", source: "" };
  if (lyricsCache[trackId]) return lyricsCache[trackId];

  var result = { success: false, lyrics: "", source: "Amazon Music" };
  try {
    var data = apiData("lyrics", { id: trackId }) || {};
    var lyrics = "";
    if (data.lyrics) {
      if (data.lyrics.text) {
        lyrics = data.lyrics.text;
      } else if (Array.isArray(data.lyrics.synced)) {
        var parts = [];
        for (var i = 0; i < data.lyrics.synced.length; i++) {
          var line = data.lyrics.synced[i];
          parts.push(line && line.text ? line.text : "");
        }
        lyrics = parts.join("\n");
      }
    } else if (data.text) {
      lyrics = data.text;
    }
    result.success = !!lyrics;
    result.lyrics = lyrics;
  } catch (e) {
    if (settings.debug) log.debug("getLyrics failed: " + e);
  }

  lyricsCache[trackId] = result;
  trimCache(lyricsCache, LYRICS_CACHE_MAX);
  return result;
}

/* ============================================================================
 * Availability
 * ==========================================================================*/

function checkAvailability(isrc, trackName, artistName) {
  var queries = [];
  if (isrc) queries.push(String(isrc));
  if (trackName) queries.push(String(trackName) + " " + String(artistName || ""));

  for (var i = 0; i < queries.length; i++) {
    try {
      var results = searchTracks(queries[i]);
      if (results.length) {
        return { available: true, track_id: results[0].id, quality: settings.quality || "Normal" };
      }
    } catch (e) {
      if (settings.debug) log.warn("availability search failed: " + e);
    }
  }
  return { available: false };
}

/* ============================================================================
 * Stream quality selection
 * ==========================================================================*/

function qualityOrder(quality) {
  var order = ["Max", "Master", "High", "Normal", "Medium", "Low", "Free"];
  var i = order.indexOf(String(quality));
  return i < 0 ? 99 : i;
}

/* Rank a stream's `quality` code (Amazon codes like UHD_192, SD_HIGH, LD_LOW). */
function streamTier(stream) {
  var q = String(stream && stream.quality || "").toUpperCase();
  if (/UHD_192/.test(q)) return 0;
  if (/UHD_96/.test(q)) return 1;
  if (/UHD_48|UHD_44|HD_44/.test(q)) return 2;
  if (/SD_HIGH/.test(q)) return 3;
  if (/SD_MEDIUM/.test(q)) return 4;
  if (/SD_LOW/.test(q)) return 5;
  if (/LD_/.test(q)) return 6;
  return 99;
}

function streamFormat(stream) {
  var codec = String(stream && stream.codec || "").toLowerCase();
  if (codec.indexOf("flac") >= 0) return "flac";
  if (codec.indexOf("opus") >= 0 || codec.indexOf("ogg") >= 0) return "opus";
  if (codec.indexOf("ec-3") >= 0 || codec.indexOf("ac-4") >= 0 || codec.indexOf("aac") >= 0) return "m4a";
  return "unknown";
}

/* ============================================================================
 * Stream URL resolution
 * ==========================================================================*/

function getDownloadUrl(trackId, quality) {
  if (!trackId) {
    return { success: false, error: "Missing track id", error_type: "not_found" };
  }
  quality = quality || settings.quality || "Normal";
  var targetTier = qualityOrder(quality);

  var streamInfo = null;
  try {
    var streams = apiData("stream_urls", { id: trackId }) || [];
    if (!Array.isArray(streams)) streams = streams ? [streams] : [];
    var best = null;
    // Pass 1: exact quality tier; Pass 2: anything, highest bandwidth.
    for (var pass = 0; pass < 2 && !best; pass++) {
      for (var i = 0; i < streams.length; i++) {
        var s = streams[i];
        if (!s || !s.base_url) continue;
        var tier = streamTier(s);
        var matches = (pass === 0) ? (tier === targetTier) : true;
        if (!matches) continue;
        if (!best || ((s.bandwidth || 0) > (best.bandwidth || 0))) best = s;
      }
    }
    streamInfo = best;
  } catch (e) {
    if (settings.debug) log.debug("stream_urls failed: " + e);
  }

  if (!streamInfo) {
    return {
      success: false,
      error: "No stream URLs found for track",
      error_type: "stream_error"
    };
  }

  var track = getTrack(trackId);
  var baseUrl = streamInfo.base_url || "";
  var pssh = streamInfo.pssh || "";
  var apiBase = apiBase();

  // Determine stream type from URL: .mpd = DASH, .m3u8 = HLS, else segmented.
  var streamType = "segmented";
  var manifestUrl = "";
  if (/\.mpd(\?|$)/i.test(baseUrl)) {
    streamType = "DASH";
    manifestUrl = baseUrl;
  } else if (/\.m3u8(\?|$)/i.test(baseUrl)) {
    streamType = "HLS";
    manifestUrl = baseUrl;
  }

  return {
    success: true,
    url: baseUrl,
    base_url: baseUrl,
    manifestUrl: manifestUrl,
    streamType: streamType,
    format: streamFormat(streamInfo),
    mime_type: String(streamInfo.codec || "audio/unknown"),
    quality: quality,
    stream_quality: streamInfo.quality || "",
    bitrate: streamInfo.bandwidth || 0,
    sample_rate: streamInfo.sample_rate || 0,
    codec: streamInfo.codec || "",
    title: track ? track.name : "",
    artist: track ? track.artists : "",
    duration_ms: track ? track.duration_ms : 0,
    cover_url: track ? track.images : "",
    // Media3 / ExoPlayer Widevine DRM configuration fields.
    // Amazon Music full tracks are Widevine-DRM protected (CENC). The app's
    // Media3 player should use MediaItem.DrmConfiguration with C.WIDEVINE_UUID
    // and request a license from licenseServerUrl with the PSSH.
    drm: true,
    drmScheme: "widevine",
    drmUuid: "edef8ba9-79d6-4ace-a3c8-27dcd51d21ed", // C.WIDEVINE_UUID
    licenseServerUrl: apiBase + "/widevine_key",
    pssh: pssh,
    keyRequestProperties: {
      "Authorization": "Bearer " + (settings.accessToken || ""),
      "Content-Type": "application/json"
    },
    segments: streamInfo.segments || [],
    segmented: true,
    streamInfo: streamInfo,
    client: "amazon-music-api",
    user_agent: EXT_NAME + "/1.0"
  };
}

/* ============================================================================
 * Download
 * ==========================================================================*/

function download(a, b, c, d) {
  var request;
  var progress;
  if (a && typeof a === "object") {
    request = a;
    progress = typeof b === "function" ? b : null;
  } else {
    request = { track_id: a, quality: b, output_path: c };
    progress = typeof d === "function" ? d : null;
  }
  if (!progress) progress = function () {};

  var trackId = request.track_id || request.video_id || request.id || "";
  var quality = request.quality || settings.quality || "Normal";

  if (!trackId) {
    var availability = checkAvailability(
      request.isrc,
      request.track_name || request.title,
      request.artist_name || request.artist
    );
    if (availability.available) trackId = availability.track_id;
  }

  if (!trackId) {
    return { success: false, error: "Track not found", error_type: "not_found" };
  }

  var info = getDownloadUrl(trackId, quality);
  if (!info.success) {
    return { success: false, error: info.error, error_type: info.error_type || "stream_error" };
  }

  // Amazon Music tracks are Widevine-DRM protected segmented streams.
  // Direct file download won't produce a playable file without decryption.
  // Use Media3/ExoPlayer streaming (see info.drm, info.licenseServerUrl,
  // info.pssh, info.manifestUrl) instead.
  if (info.drm) {
    return {
      success: false,
      error: "Track is Widevine-DRM protected. Use Media3 streaming (manifestUrl + licenseServerUrl) instead of file download.",
      error_type: "drm_protected",
      drm: true,
      manifestUrl: info.manifestUrl,
      licenseServerUrl: info.licenseServerUrl,
      pssh: info.pssh,
      streamType: info.streamType
    };
  }

  var outputPath = request.output_path || request.outputPath || "";
  if (!outputPath) {
    var dir = request.output_dir || request.outputDir || "downloads";
    var base = sanitizeFilename(
      (request.track_name || request.title || info.title || trackId) + " - " +
      (request.artist_name || request.artist || info.artist || "Amazon Music")
    );
    var ext = info.format === "flac" ? ".flac" : (info.format === "opus" ? ".opus" : ".m4a");
    outputPath = String(dir).replace(/\/+$/, "") + "/" + base + ext;
  }

  var result;
  try {
    result = file.download(info.url, outputPath, {
      headers: {
        "User-Agent": info.user_agent || EXT_NAME + "/1.0",
        "Authorization": "Bearer " + (settings.accessToken || ""),
        "Accept": "*/*"
      },
      onProgress: function (received, total) {
        progress(total > 0 ? received / total : 0);
      }
    });
  } catch (e) {
    return { success: false, error: "Download failed: " + e, error_type: "download_error" };
  }

  if (!result || !result.success) {
    return {
      success: false,
      error: "Download failed: " + (result && result.error ? result.error : "unknown error"),
      error_type: "download_error"
    };
  }

  return {
    success: true,
    file_path: outputPath,
    format: info.format,
    actual_bit_depth: 0,
    actual_sample_rate: 0,
    title: info.title || request.track_name || "",
    artist: info.artist || request.artist_name || "",
    album: request.album_name || "",
    cover_url: info.cover_url || "",
    isrc: request.isrc || "",
    drm: info.drm,
    segmented: info.segmented
  };
}

/* ============================================================================
 * URL handling (music.amazon.com)
 * ==========================================================================*/

function parseUrl(raw) {
  try {
    var u = new URL(raw);
    return { host: u.hostname || "", path: u.pathname || "", query: u.search || "" };
  } catch (e) {}
  var m = String(raw || "").match(/^[a-z]+:\/\/([^\/?#]+)(\/[^?#]*)?(\?[^#]*)?/i);
  return {
    host: m && m[1] ? m[1] : "",
    path: m && m[2] ? m[2] : "",
    query: m && m[3] ? m[3] : ""
  };
}

function queryParam(query, name) {
  var q = String(query || "");
  if (q.charAt(0) === "?") q = q.slice(1);
  var parts = q.split("&");
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    var eq = parts[i].indexOf("=");
    var rawKey = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
    var rawVal = eq >= 0 ? parts[i].slice(eq + 1) : "";
    if (decodeURIComponent(rawKey.replace(/\+/g, " ")) === name) {
      return decodeURIComponent(rawVal.replace(/\+/g, " "));
    }
  }
  return "";
}

function handleURL(url) {
  var parsed = parseUrl(url);
  var host = String(parsed.host || "").toLowerCase();
  var path = parsed.path || "";
  var query = parsed.query || "";

  var trackId = queryParam(query, "trackAsin") || queryParam(query, "id");
  var listId = queryParam(query, "list");

  // music.amazon.com/albums/B0...?trackAsin=B0...  -> track
  if (trackId) {
    var type = queryParam(query, "type") || "track";
    if (type === "track") {
      return { success: true, type: "track", track: getTrack(trackId) };
    }
    if (type === "album") {
      return { success: true, type: "album", album: getAlbum(trackId) };
    }
    if (type === "artist") {
      return { success: true, type: "artist", artist: getArtist(trackId) };
    }
    if (type === "playlist") {
      return { success: true, type: "playlist", playlist: getPlaylist(trackId) };
    }
    return { success: true, type: "track", track: getTrack(trackId) };
  }

  if (listId) {
    var pl = getPlaylist(listId);
    return {
      success: true,
      type: "playlist",
      playlist: pl
    };
  }

  var m = path.match(/(?:^|\/)(albums|artists|playlists|user-playlists)\/([A-Za-z0-9]+)/);
  if (m) {
    var kind = m[1];
    var id = m[2];
    if (kind === "albums") return { success: true, type: "album", album: getAlbum(id) };
    if (kind === "artists") return { success: true, type: "artist", artist: getArtist(id) };
    if (kind === "playlists" || kind === "user-playlists") {
      return { success: true, type: "playlist", playlist: getPlaylist(id) };
    }
  }

  return { success: false, error: "Unsupported URL: " + url };
}

/* ============================================================================
 * Registration
 * ==========================================================================*/

registerExtension({
  initialize: initialize,
  cleanup: cleanup,
  clearCache: clearCache,

  searchTracks: searchTracks,
  customSearch: customSearch,
  getHomeFeed: getHomeFeed,
  getLyrics: getLyrics,
  getTrack: getTrack,
  getAlbum: getAlbum,
  getArtist: getArtist,
  getPlaylist: getPlaylist,

  handleURL: handleURL,

  checkAvailability: checkAvailability,
  getDownloadUrl: getDownloadUrl,
  download: download
});
