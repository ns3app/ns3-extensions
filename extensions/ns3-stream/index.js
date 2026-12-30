/* ============================================================================
 * ns3 Stream
 * YouTube Music streaming provider for the ns3 app.
 * Author: Issan Naik
 *
 * One file, no imports/requires: the extension runtime loads this script as-is.
 * ==========================================================================*/

var EXT_ID = "ns3-stream";
var EXT_NAME = "ns3 Stream";

var settings = {};
var activeRegion = "";
var visitorData = "";
var trackCache = {};
var searchCache = {};
var videoTypeCache = {};
var suggestionCache = {};
var lyricsCache = {};
var SEARCH_CACHE_MAX = 40;
var TRACK_CACHE_MAX = 200;
var VIDEO_TYPE_CACHE_MAX = 400;
var LYRICS_CACHE_MAX = 100;

function trimCache(map, maxEntries) {
  var keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  var excess = keys.length - maxEntries;
  for (var i = 0; i < excess; i++) delete map[keys[i]];
}

/* Region code used in every Innertube request context. */
function regionCode() {
  var value = String(settings.region || "IN").toUpperCase();
  return /^[A-Z]{2}$/.test(value) ? value : "IN";
}

var REGION_NAMES = {
  IN: "India",
  PK: "Pakistan",
  US: "USA",
  GB: "UK",
  JP: "Japan",
  ID: "Indonesia",
  BR: "Brazil",
  DE: "Germany"
};

/*
 * Broad discovery queries ("latest songs", "top hits 2026") are not tied to
 * an artist or title, and YouTube's search alone barely localizes them.
 * Adding the selected region name makes the region setting visibly useful
 * without touching specific song/artist searches.
 */
var DISCOVERY_WORDS = {
  latest: 1, new: 1, top: 1, best: 1, trending: 1, popular: 1, viral: 1,
  hit: 1, hits: 1, song: 1, songs: 1, track: 1, tracks: 1, music: 1,
  playlist: 1, playlists: 1, album: 1, albums: 1, chart: 1, charts: 1,
  weekly: 1, mix: 1, mixes: 1, gaana: 1, gane: 1, gaane: 1, geet: 1
};
var DISCOVERY_NOUNS = {
  song: 1, songs: 1, track: 1, tracks: 1, music: 1, playlist: 1,
  playlists: 1, album: 1, albums: 1, hits: 1, chart: 1, charts: 1,
  mix: 1, mixes: 1, gaana: 1, gane: 1, gaane: 1, geet: 1
};

function withRegionHint(query, region) {
  var name = REGION_NAMES[region];
  if (!name) return query;
  var words = String(query || "").toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter(function (word) { return !!word; });
  if (!words.length) return query;
  var hasNoun = false;
  for (var i = 0; i < words.length; i++) {
    var word = words[i];
    if (/^\d+$/.test(word)) continue;
    if (!DISCOVERY_WORDS[word]) return query;
    if (DISCOVERY_NOUNS[word]) hasNoun = true;
  }
  if (!hasNoun) return query;
  return query + " " + name;
}

/* ----------------------------------------------------------------------------
 * Innertube clients
 * The player is tried with several clients because YouTube changes which
 * clients are allowed to return audio stream URLs over time.
 * --------------------------------------------------------------------------*/
var CLIENTS = {
  web_remix: {
    name: "WEB_REMIX",
    version: "1.20260101.01.00",
    id: "67",
    host: "https://music.youtube.com",
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  },
  android: {
    name: "ANDROID",
    version: "21.51.370",
    id: "3",
    host: "https://www.youtube.com",
    ua: "com.google.android.youtube/21.51.370 (Linux; U; Android 11) gzip",
    extra: { androidSdkVersion: 30, osName: "Android", osVersion: "11" }
  },
  ios: {
    name: "IOS",
    version: "21.51.1",
    id: "5",
    host: "https://www.youtube.com",
    ua: "com.google.ios.youtube/21.51.1 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
    extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.1.0.22B83" }
  },
  ios_producer: {
    name: "IOS_PRODUCER",
    version: "0.147.945",
    id: "92",
    host: "https://www.youtube.com",
    ua: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" }
  },
  tv_simply: {
    name: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
    version: "2.0",
    id: "85",
    host: "https://www.youtube.com",
    ua: "Mozilla/5.0 (PlayStation; PlayStation 5/2.26) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0 Safari/605.1.15"
  },
  android_vr: {
    name: "ANDROID_VR",
    version: "1.62.27",
    id: "28",
    host: "https://www.youtube.com",
    ua: "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12; en; Quest 3) gzip",
    extra: { androidSdkVersion: 32, deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12" }
  }
};

var PLAYER_CLIENT_ORDER = ["android", "ios", "web_remix", "tv_simply", "android_vr"];

/* ============================================================================
 * Lifecycle
 * ==========================================================================*/

function initialize(config) {
  var previousRegion = activeRegion;
  settings = config || {};
  var region = regionCode();
  var regionChanged = previousRegion !== "" && previousRegion !== region;

  searchCache = {};
  trackCache = {};

  if (regionChanged) {
    // Drop the old region's visitor session so the new region gets a fresh one.
    visitorData = "";
    try {
      storage.remove("visitorData");
    } catch (e) {}
  } else {
    try {
      visitorData = storage.get("visitorData") || "";
    } catch (e) {
      visitorData = "";
    }
  }
  activeRegion = region;

  if (settings.debug) {
    log.info(
      EXT_NAME + " initialized (region=" + region +
      (regionChanged ? ", session reset" : "") + ")"
    );
  }
  return true;
}

function cleanup() {
  trackCache = {};
  searchCache = {};
  if (settings.debug) log.info(EXT_NAME + " cleanup");
}

function clearCache() {
  trackCache = {};
  searchCache = {};
  videoTypeCache = {};
  suggestionCache = {};
  lyricsCache = {};
  artistIdCache = {};
  visitorData = "";
  try {
    storage.remove("visitorData");
  } catch (e) {}
  return { success: true, message: "Cache cleared" };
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

/* Depth-first walk over a parsed JSON value. */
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

/* Collect every value stored under `key` anywhere in `node`. */
function findAll(node, key) {
  var out = [];
  walk(node, function (obj) {
    if (obj[key] !== undefined && obj[key] !== null) out.push(obj[key]);
  });
  return out;
}

/* First endpoint object of the given kind that carries an id. */
function findEndpoint(node, key, idField) {
  var found = null;
  walk(node, function (obj) {
    if (found) return;
    var candidate = obj[key];
    if (candidate && typeof candidate === "object" && (!idField || candidate[idField])) {
      found = candidate;
    }
  });
  return found;
}

/* Largest thumbnail URL anywhere inside `node`. */
function pickThumbnail(node) {
  var best = "";
  var bestWidth = -1;
  walk(node, function (obj) {
    if (!obj.thumbnails || !obj.thumbnails.length) return;
    for (var i = 0; i < obj.thumbnails.length; i++) {
      var t = obj.thumbnails[i];
      if (!t || !t.url) continue;
      var w = typeof t.width === "number" ? t.width : 0;
      if (w > bestWidth) {
        bestWidth = w;
        best = t.url;
      }
    }
  });
  // Ask YouTube for a larger rendition when the response only offers small art.
  if (best && bestWidth >= 0 && bestWidth < 300) {
    best = best.replace(/=w\d+-h\d+/, "=w544-h544");
  }
  return best;
}

function parseDurationText(value) {
  if (!value) return 0;
  var m = String(value).trim().match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!m) return 0;
  if (m[3] !== undefined) {
    return ((parseInt(m[1], 10) * 3600) + (parseInt(m[2], 10) * 60) + parseInt(m[3], 10)) * 1000;
  }
  return ((parseInt(m[1], 10) * 60) + parseInt(m[2], 10)) * 1000;
}

function yearFromText(value) {
  var m = String(value || "").match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : "";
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

/* URL parsing with a regex fallback for older runtimes. */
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

/* ============================================================================
 * Innertube transport
 * ==========================================================================*/

function clientContext(client) {
  var clientObj = {
    clientName: client.name,
    clientVersion: client.version,
    hl: "en",
    gl: regionCode()
  };
  if (client.extra) {
    for (var key in client.extra) {
      if (Object.prototype.hasOwnProperty.call(client.extra, key)) clientObj[key] = client.extra[key];
    }
  }
  if (visitorData) clientObj.visitorData = visitorData;
  return { client: clientObj };
}

function rememberVisitor(value) {
  if (!value || value === visitorData) return;
  visitorData = value;
  try {
    storage.set("visitorData", value);
  } catch (e) {}
}

function innertube(path, body, client) {
  client = client || CLIENTS.web_remix;

  var payload = {};
  if (body) {
    for (var key in body) {
      if (Object.prototype.hasOwnProperty.call(body, key)) payload[key] = body[key];
    }
  }
  payload.context = clientContext(client);

  var headers = {
    "Content-Type": "application/json",
    "User-Agent": client.ua,
    "X-Youtube-Client-Name": client.id,
    "X-Youtube-Client-Version": client.version
  };

  var response = http.post(
    client.host + "/youtubei/v1/" + path + "?prettyPrint=false",
    JSON.stringify(payload),
    headers
  );

  if (!response || !response.ok) {
    throw new Error("request failed: " + path + " HTTP " + (response ? response.statusCode : "?"));
  }

  if (response.headers) {
    var headerVisitor = response.headers["X-Goog-Visitor-Id"] || response.headers["x-goog-visitor-id"];
    if (headerVisitor) rememberVisitor(headerVisitor);
  }

  var data = JSON.parse(response.body);
  if (data && data.responseContext && data.responseContext.visitorData) {
    rememberVisitor(data.responseContext.visitorData);
  }
  return data;
}

function playerDetails(videoId, client) {
  try {
    return innertube("player", {
      videoId: videoId,
      contentCheckOk: true,
      racyCheckOk: true,
      playbackContext: {
        contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS" }
      }
    }, client);
  } catch (e) {
    if (settings.debug) log.debug("player failed (" + client.name + "): " + e);
    return null;
  }
}

/* ============================================================================
 * Response parsing
 * ==========================================================================*/

function pageTypeOf(browseEndpoint) {
  try {
    return browseEndpoint.browseEndpointContextSupportedConfigs
      .browseEndpointContextMusicConfig.pageType || "";
  } catch (e) {
    return "";
  }
}

function kindFromPageType(pageType, label) {
  var p = String(pageType || "").toUpperCase();
  if (p.indexOf("ARTIST") >= 0 || p.indexOf("USER_CHANNEL") >= 0) return "artist";
  if (p.indexOf("ALBUM") >= 0) return "album";
  if (p.indexOf("PLAYLIST") >= 0 || p.indexOf("PODCAST") >= 0) return "playlist";

  var l = String(label || "").toLowerCase();
  if (l === "artist" || l === "profile") return "artist";
  if (l === "album" || l === "single" || l === "ep") return "album";
  if (l === "playlist") return "playlist";
  if (l === "song" || l === "video" || l === "episode") return "track";
  return "";
}

function albumTypeFromLabel(label) {
  var l = String(label || "").toLowerCase();
  if (l.indexOf("single") === 0) return "single";
  if (l.indexOf("ep") === 0) return "ep";
  if (l.indexOf("playlist") === 0) return "playlist";
  return "album";
}

/* Item-level endpoint of a responsive list row (does not look into subtitles). */
function rowEndpoint(row) {
  var nav = row.navigationEndpoint || {};
  if (nav.browseEndpoint) return { kind: "browse", data: nav.browseEndpoint };
  if (nav.watchEndpoint) return { kind: "watch", data: nav.watchEndpoint };
  if (nav.watchPlaylistEndpoint) return { kind: "watchPlaylist", data: nav.watchPlaylistEndpoint };

  var overlay = row.overlay && row.overlay.musicItemThumbnailOverlayRenderer;
  var play = overlay && overlay.content && overlay.content.musicPlayButtonRenderer;
  if (play && play.playNavigationEndpoint && play.playNavigationEndpoint.watchEndpoint) {
    return { kind: "watch", data: play.playNavigationEndpoint.watchEndpoint };
  }

  if (row.playlistItemData && row.playlistItemData.videoId) {
    return { kind: "watch", data: { videoId: row.playlistItemData.videoId } };
  }

  var columns = row.flexColumns || [];
  if (columns.length) {
    var text = columns[0].musicResponsiveListItemFlexColumnRenderer &&
      columns[0].musicResponsiveListItemFlexColumnRenderer.text;
    var runs = text && text.runs ? text.runs : [];
    for (var i = 0; i < runs.length; i++) {
      var runNav = runs[i].navigationEndpoint || {};
      if (runNav.watchEndpoint && runNav.watchEndpoint.videoId) {
        return { kind: "watch", data: runNav.watchEndpoint };
      }
      if (runNav.browseEndpoint && runNav.browseEndpoint.browseId) {
        return { kind: "browse", data: runNav.browseEndpoint };
      }
    }
  }
  return null;
}

function flexColumnTexts(row) {
  var out = [];
  var columns = row.flexColumns || [];
  for (var i = 0; i < columns.length; i++) {
    var renderer = columns[i].musicResponsiveListItemFlexColumnRenderer;
    out.push(textOf(renderer && renderer.text).trim());
  }
  return out;
}

function fixedColumnTexts(row) {
  var out = [];
  var columns = row.fixedColumns || [];
  for (var i = 0; i < columns.length; i++) {
    var renderer = columns[i].musicResponsiveListItemFixedColumnRenderer;
    out.push(textOf(renderer && renderer.text).trim());
  }
  return out;
}

function durationFromText(value) {
  var direct = parseDurationText(value);
  if (direct) return direct;
  var parts = String(value || "").split(" • ");
  for (var i = 0; i < parts.length; i++) {
    var ms = parseDurationText(parts[i]);
    if (ms) return ms;
  }
  return 0;
}

function rowDurationMs(row, columns, fixed) {
  for (var i = 0; i < fixed.length; i++) {
    var ms = parseDurationText(fixed[i]);
    if (ms) return ms;
  }
  for (var j = columns.length - 1; j >= 0; j--) {
    var value = durationFromText(columns[j]);
    if (value) return value;
  }
  return 0;
}

/* MUSIC_VIDEO_TYPE_ATV marks an official "song" result; UGC marks uploads. */
function videoTypeOf(watchEndpoint) {
  try {
    return watchEndpoint.watchEndpointMusicSupportedConfigs
      .watchEndpointMusicConfig.musicVideoType || "";
  } catch (e) {
    return "";
  }
}

function videoTypeRank(type) {
  if (type === "MUSIC_VIDEO_TYPE_ATV") return 0;
  if (type === "MUSIC_VIDEO_TYPE_OMV") return 1;
  if (type === "MUSIC_VIDEO_TYPE_UGC") return 3;
  return 2;
}

function rowIndex(row) {
  var n = parseInt(textOf(row.index), 10);
  return isNaN(n) ? 0 : n;
}

/*
 * Normalize one musicResponsiveListItemRenderer into a provider item:
 * { kind, id, name, artists, album_name, duration_ms, images,
 *   album_type, release_date }
 */
function rowVideoType(row) {
  var nav = row.navigationEndpoint || {};
  var vt = nav.watchEndpoint ? videoTypeOf(nav.watchEndpoint) : "";
  if (vt) return vt;
  var overlay = row.overlay && row.overlay.musicItemThumbnailOverlayRenderer;
  var play = overlay && overlay.content && overlay.content.musicPlayButtonRenderer;
  if (play && play.playNavigationEndpoint && play.playNavigationEndpoint.watchEndpoint) {
    vt = videoTypeOf(play.playNavigationEndpoint.watchEndpoint);
    if (vt) return vt;
  }
  var columns = row.flexColumns || [];
  if (columns.length) {
    var text = columns[0].musicResponsiveListItemFlexColumnRenderer &&
      columns[0].musicResponsiveListItemFlexColumnRenderer.text;
    var runs = text && text.runs ? text.runs : [];
    for (var i = 0; i < runs.length; i++) {
      var runNav = runs[i].navigationEndpoint || {};
      if (runNav.watchEndpoint) {
        vt = videoTypeOf(runNav.watchEndpoint);
        if (vt) return vt;
      }
    }
  }
  return "";
}

function extractBrowseIdsByType(runs, matchType) {
  var out = [];
  var seen = {};
  if (!runs || !runs.length) return out;
  for (var i = 0; i < runs.length; i++) {
    var be = runs[i] && runs[i].navigationEndpoint && runs[i].navigationEndpoint.browseEndpoint;
    if (!be || !be.browseId) continue;
    var pt = pageTypeOf(be).toUpperCase();
    if (pt.indexOf(matchType) >= 0 && !seen[be.browseId]) {
      seen[be.browseId] = true;
      out.push(be.browseId);
    }
  }
  return out;
}

function flexColumnRuns(row, index) {
  var columns = row.flexColumns || [];
  var renderer = columns[index] && columns[index].musicResponsiveListItemFlexColumnRenderer;
  return (renderer && renderer.text && renderer.text.runs) ? renderer.text.runs : [];
}

function parseRow(row) {
  var columns = flexColumnTexts(row);
  var fixed = fixedColumnTexts(row);
  var title = columns[0] || "";
  if (!title) return null;

  var subtitle = columns[1] || "";
  var parts = subtitle.split(" • ");
  var label = (parts[0] || "").trim();

  // Podcast episodes are not part of the music schema this provider targets.
  if (/^(episode|podcast)$/i.test(label)) return null;

  var endpoint = rowEndpoint(row);
  var videoId = "";
  var browseId = "";
  var pageType = "";
  var videoType = "";

  if (endpoint && endpoint.kind === "watch") {
    videoId = endpoint.data.videoId || "";
    videoType = videoTypeOf(endpoint.data);
  } else if (endpoint && endpoint.kind === "browse") {
    browseId = endpoint.data.browseId || "";
    pageType = pageTypeOf(endpoint.data);
  }
  if (!videoType) videoType = rowVideoType(row);

  var kind = kindFromPageType(pageType, "");
  if (!kind) {
    if (videoId) kind = "track";
    else kind = kindFromPageType("", label);
  }
  if (!kind) return null;

  var id = kind === "track" ? videoId : browseId;
  if (!id) return null;

  var artists = "";
  var albumName = "";
  var displaySubtitle = "";
  var artistIds = [];
  var albumId = "";
  if (kind === "artist") {
    artists = title;
    displaySubtitle = subtitle;
  } else if (kind === "track") {
    if (/^(song|video)$/i.test(label)) {
      artists = parts[1] || "";
      // Some rows put the duration where the artist would normally be.
      if (!/[a-z]/i.test(artists) && durationFromText(artists)) artists = "";
      if (parts[2] && !durationFromText(parts[2])) albumName = parts[2];
    } else if (parts.length > 1 && durationFromText(subtitle)) {
      // Filtered "Songs" rows: artists • album • duration
      artists = parts[0];
      if (parts[1] && !durationFromText(parts[1])) albumName = parts[1];
    } else if (parts.length > 1 && /views|plays/i.test(parts[parts.length - 1])) {
      artists = parts[0];
      displaySubtitle = parts[0] + " • " + parts[parts.length - 1];
    } else {
      artists = subtitle;
    }

    if (!albumName && columns[2] &&
        !/plays|views|songs|minutes|hours/i.test(columns[2]) &&
        !parseDurationText(columns[2])) {
      albumName = columns[2];
    }
    if (!displaySubtitle) {
      if (artists && columns[2] && /\bplays\b/i.test(columns[2])) {
        displaySubtitle = artists + " • " + columns[2];
      } else {
        displaySubtitle = artists || subtitle;
      }
    }
    artistIds = extractBrowseIdsByType(flexColumnRuns(row, 1), "ARTIST");
    var albumIds = extractBrowseIdsByType(flexColumnRuns(row, 2), "ALBUM");
    if (!albumIds.length) albumIds = extractBrowseIdsByType(flexColumnRuns(row, 1), "ALBUM");
    albumId = albumIds[0] || "";
  } else {
    var knownTypeLabel = /^(album|single|ep|playlist)$/i.test(label);
    if (knownTypeLabel) {
      artists = /^\d{4}$/.test(parts[1] || "") ? "" : (parts[1] || "");
    } else {
      artists = label; // e.g. playlist owner
    }
    displaySubtitle = subtitle;
  }

  return {
    kind: kind,
    id: id,
    name: title,
    artists: artists,
    subtitle: displaySubtitle,
    album_name: kind === "album" ? title : albumName,
    album_id: albumId,
    artist_ids: artistIds,
    duration_ms: rowDurationMs(row, columns, fixed),
    images: pickThumbnail(row.thumbnail || row),
    album_type: kind === "album" || kind === "playlist" ? albumTypeFromLabel(label) : "",
    release_date: kind === "album" ? yearFromText(parts[2] || "") : "",
    video_type: videoType,
    label: label,
    has_views: /\bviews\b/i.test(subtitle) ||
      !!(columns[2] && /\bviews\b/i.test(columns[2]))
  };
}

/* Normalize a musicTwoRowItemRenderer (used inside browse carousels). */
function parseTwoRow(renderer) {
  var title = textOf(renderer.title).trim();
  if (!title) return null;
  var subtitle = textOf(renderer.subtitle).trim();
  var parts = subtitle.split(" • ");
  var label = (parts[0] || "").trim();

  var nav = renderer.navigationEndpoint || {};
  var browse = nav.browseEndpoint || null;
  var watch = nav.watchEndpoint || null;
  if (!browse && !watch) return null;

  var pageType = browse ? pageTypeOf(browse) : "";
  var kind = kindFromPageType(pageType, label);
  if (!kind) {
    if (watch) kind = "track";
    else if (browse) kind = label && /^artist/i.test(label) ? "artist" : "album";
  }
  if (!kind) return null;

  var id = kind === "track" ? (watch && watch.videoId) : (browse && browse.browseId);
  if (!id) return null;

  var knownLabel = /^(album|single|ep|playlist|song|video|podcast|episode)$/i.test(label);
  var artists = "";
  if (kind === "artist") {
    artists = title;
  } else if (knownLabel) {
    artists = /^\d{4}$/.test(parts[1] || "") ? "" : (parts[1] || "");
  } else {
    // e.g. New Release Mix subtitle: "Soham Naik & The Rebel..." (no type prefix)
    artists = subtitle;
  }

  var subtitleRuns = renderer.subtitle && renderer.subtitle.runs ? renderer.subtitle.runs : [];
  return {
    kind: kind,
    id: id,
    name: title,
    artists: artists,
    subtitle: subtitle,
    artist_ids: extractBrowseIdsByType(subtitleRuns, "ARTIST"),
    album_name: kind === "album" ? title : "",
    duration_ms: 0,
    images: pickThumbnail(renderer.thumbnailRenderer || renderer.thumbnail || renderer),
    album_type: kind === "album" || kind === "playlist" ? albumTypeFromLabel(label) : "",
    release_date: yearFromText(subtitle),
    video_type: watch ? videoTypeOf(watch) : "",
    label: label,
    has_views: /\bviews\b/i.test(subtitle)
  };
}

/* Normalize the top result card (musicCardShelfRenderer). */
function parseCard(card) {
  var title = textOf(card.title).trim();
  if (!title) return null;
  var subtitle = textOf(card.subtitle).trim();
  var parts = subtitle.split(" • ");
  var label = (parts[0] || "").trim();
  if (/^(episode|podcast)$/i.test(label)) return null;
  var kind = kindFromPageType("", label);
  if (!kind) return null;

  var id = "";
  if (kind === "track") {
    var watch = findEndpoint(card, "watchEndpoint", "videoId");
    id = watch && watch.videoId ? watch.videoId : "";
  } else {
    var browse = findEndpoint(card, "browseEndpoint", "browseId");
    id = browse && browse.browseId ? browse.browseId : "";
  }
  if (!id) return null;

  return {
    kind: kind,
    id: id,
    name: title,
    artists: kind === "artist" ? title : (parts[1] || ""),
    album_name: kind === "album" ? title : "",
    duration_ms: 0,
    images: pickThumbnail(card.thumbnail || {}),
    album_type: kind === "album" || kind === "playlist" ? albumTypeFromLabel(label) : "",
    release_date: yearFromText(subtitle),
    label: label
  };
}

function toTrack(item) {
  return {
    id: item.id,
    name: item.name,
    artists: item.artists || "",
    album_name: item.album_name || "",
    duration_ms: item.duration_ms || 0,
    images: item.images || ""
  };
}

function collectTracks(data, allowAllTracks) {
  var rows = findAll(data, "musicResponsiveListItemRenderer");
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var parsed = parseRow(rows[i]);
    if (!parsed || parsed.kind !== "track") continue;
    if (!allowAllTracks && !isOfficialSong(parsed)) continue;
    var track = toTrack(parsed);
    track.track_number = rowIndex(rows[i]) || (out.length + 1);
    out.push(track);
  }
  return out;
}

/* ============================================================================
 * Search
 * ==========================================================================*/

/* Strictly allow official songs only (never OMV, UGC, podcast episodes, or videos). */
function isOfficialSong(item) {
  if (!item) return false;
  var type = String(item.video_type || "");
  if (type === "MUSIC_VIDEO_TYPE_ATV") return true;
  if (type && type !== "MUSIC_VIDEO_TYPE_ATV") return false;
  var label = String(item.label || "");
  if (/\bvideo\b|live session|reaction|podcast|episode|movie/i.test(label)) return false;
  if (/\bviews\b/i.test(String(item.subtitle || "")) || item.has_views) return false;
  if (/^song$/i.test(label)) return true;
  return false;
}

/*
 * Search filters (YouTube Music "params" values) for each result type.
 * These return dedicated shelves with their own continuations.
 */
var SEARCH_FILTERS = [
  { type: "track", params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D" },
  { type: "album", params: "EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D" },
  { type: "artist", params: "EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D" },
  { type: "playlist", params: "EgWKAQIoAWoKEAkQChAFEAMQBA%3D%3D" }
];

function collectSearchItems(data, push, markTop) {
  var cards = findAll(data, "musicCardShelfRenderer");
  for (var c = 0; c < cards.length; c++) {
    var parsedCard = parseCard(cards[c]);
    if (parsedCard && markTop && c === 0) parsedCard.is_top_result = true;
    push(parsedCard);
  }

  var rows = findAll(data, "musicResponsiveListItemRenderer");
  for (var r = 0; r < rows.length; r++) push(parseRow(rows[r]));

  var twoRows = findAll(data, "musicTwoRowItemRenderer");
  for (var t = 0; t < twoRows.length; t++) push(parseTwoRow(twoRows[t]));
}

function searchNextToken(data) {
  var token = null;
  walk(data, function (obj) {
    if (token) return;
    var next = obj.nextContinuationData;
    if (next && typeof next.continuation === "string" && next.continuation) {
      token = next.continuation;
    }
  });
  return token;
}

function getSearchSuggestions(query) {
  query = String(query || "").trim();
  if (!query) return [];
  var region = regionCode();
  var key = region + "|" + query.toLowerCase();
  var cached = suggestionCache[key];
  if (cached && (Date.now() - cached.time) < 5 * 60 * 1000) return cached.items;

  var out = [];
  var seen = {};
  try {
    var data = innertube("music/get_search_suggestions", { input: query }, CLIENTS.web_remix);
    var rows = findAll(data, "searchSuggestionRenderer");
    for (var i = 0; i < rows.length && out.length < 8; i++) {
      var text = textOf(rows[i].suggestion).trim();
      var lower = text.toLowerCase();
      if (!text || seen[lower]) continue;
      seen[lower] = true;
      out.push(text);
    }
    var historyRows = findAll(data, "historySuggestionRenderer");
    for (var h = 0; h < historyRows.length && out.length < 8; h++) {
      var hText = textOf(historyRows[h].suggestion).trim();
      var hLower = hText.toLowerCase();
      if (!hText || seen[hLower]) continue;
      seen[hLower] = true;
      out.push(hText);
    }
  } catch (e) {
    if (settings.debug) log.debug("suggestions failed: " + e);
  }
  suggestionCache[key] = { time: Date.now(), items: out };
  trimCache(suggestionCache, SEARCH_CACHE_MAX);
  return out;
}

function searchItems(query) {
  query = String(query || "").trim();
  if (!query) return [];
  var region = regionCode();
  var cacheKey = region + "|" + query.toLowerCase();
  var cached = searchCache[cacheKey];
  if (cached && (Date.now() - cached.time) < 5 * 60 * 1000) return cached.items;

  var searchQuery = withRegionHint(query, region);
  if (searchQuery !== query && settings.debug) {
    log.info("region search: " + query + " -> " + searchQuery);
  }

  var items = [];
  var seen = {};

  function push(item) {
    if (!item) return;
    // Playlists may contain videos; hide them. Keep songs/albums/artists.
    if (item.kind === "playlist") return;
    // Search results should only contain official songs, not uploads/videos.
    if (item.kind === "track" && !isOfficialSong(item)) return;
    if (item.kind === "track" && item.video_type) {
      videoTypeCache[item.id] = item.video_type;
      trimCache(videoTypeCache, VIDEO_TYPE_CACHE_MAX);
    }
    var key = item.kind + ":" + item.id;
    if (seen[key]) {
      if (item.is_top_result) {
        for (var idx = 0; idx < items.length; idx++) {
          if (items[idx].kind + ":" + items[idx].id === key) {
            items[idx].is_top_result = true;
            break;
          }
        }
      }
      return;
    }
    seen[key] = true;
    items.push(item);
  }

  // First pull the unfiltered top result card (gives YT Music's hero Top Result).
  try {
    var topData = innertube("search", { query: searchQuery });
    var topCards = findAll(topData, "musicCardShelfRenderer");
    if (topCards.length) {
      var hero = parseCard(topCards[0]);
      if (hero && (hero.kind !== "track" || isOfficialSong(hero))) {
        hero.is_top_result = true;
        push(hero);
      }
    }
  } catch (e) {
    if (settings.debug) log.debug("top result fetch skipped: " + e);
  }

  for (var i = 0; i < SEARCH_FILTERS.length; i++) {
    var filter = SEARCH_FILTERS[i];
    try {
      var data = innertube("search", { query: searchQuery, params: filter.params });
      collectSearchItems(data, push, false);

      // Songs get one extra page, since that is the main use case.
      if (filter.type === "track") {
        var token = searchNextToken(data);
        if (token) {
          var more = innertube("search", { continuation: token });
          collectSearchItems(more, push, false);
        }
      }
    } catch (e) {
      log.warn("search failed (" + filter.type + "): " + e);
    }
  }

  // Fallback if the filter params ever stop working.
  if (!items.length) {
    var fallback = innertube("search", { query: searchQuery });
    collectSearchItems(fallback, push, true);
  }

  searchCache[cacheKey] = { time: Date.now(), items: items };
  trimCache(searchCache, SEARCH_CACHE_MAX);
  return items;
}

function searchTracks(query, limit) {
  var items = searchItems(query);
  var ranked = [];
  for (var i = 0; i < items.length; i++) {
    if (items[i].kind !== "track") continue;
    ranked.push({ rank: videoTypeRank(items[i].video_type), index: i, item: items[i] });
  }
  ranked.sort(function (a, b) {
    return a.rank - b.rank || a.index - b.index;
  });

  var out = [];
  for (var j = 0; j < ranked.length; j++) out.push(toTrack(ranked[j].item));
  if (limit && out.length > limit) out = out.slice(0, limit);
  return out;
}

function customSearch(query, options) {
  var items = searchItems(query);
  var limit = options && options.limit ? options.limit : 0;
  var profile = options && options.tasteProfile ? parseTasteProfile(options.tasteProfile) : null;
  var out = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var isTop = !!item.is_top_result;
    if (item.kind === "track") {
      out.push({
        id: item.id,
        name: item.name,
        artists: item.artists,
        album_name: item.album_name,
        duration_ms: item.duration_ms,
        cover_url: item.images,
        images: item.images,
        item_type: "track",
        is_top_result: isTop
      });
    } else if (item.kind === "album") {
      out.push({
        id: item.id,
        name: item.name,
        artists: item.artists,
        album_name: item.name,
        album_type: item.album_type || "album",
        release_date: item.release_date,
        cover_url: item.images,
        images: item.images,
        item_type: "album",
        is_top_result: isTop
      });
    } else if (item.kind === "playlist") {
      out.push({
        id: item.id,
        name: item.name,
        artists: item.artists,
        album_name: item.name,
        album_type: "playlist",
        cover_url: item.images,
        images: item.images,
        item_type: "playlist",
        is_top_result: isTop
      });
    } else if (item.kind === "artist") {
      out.push({
        id: item.id,
        name: item.name,
        artists: item.name,
        cover_url: item.images,
        images: item.images,
        item_type: "artist",
        is_top_result: isTop
      });
    }
  }

  // Keep exact top-relevance results intact while gently promoting taste matches
  // in broad/secondary track results (never hiding explicit searches).
  if (profile && Object.keys(profile.topArtistRanks).length && out.length > 5) {
    var head = out.slice(0, 3);
    var tailTracks = [];
    var tailOther = [];
    for (var ti = 3; ti < out.length; ti++) {
      var entry = out[ti];
      if (entry.item_type === "track" && !entry.is_top_result) {
        tailTracks.push({
          item: entry,
          bonus: artistAffinityBonus(entry.artists, profile.topArtistRanks),
          idx: ti
        });
      } else {
        tailOther.push(entry);
      }
    }
    tailTracks.sort(function (a, b) {
      return (b.bonus - a.bonus) || (a.idx - b.idx);
    });
    out = head.concat(tailTracks.map(function (x) { return x.item; })).concat(tailOther);
  }

  if (limit && out.length > limit) out = out.slice(0, limit);
  return out;
}

/* ============================================================================
 * Home feed & Lyrics
 * ==========================================================================*/

function formatFeedItem(item) {
  if (!item || !item.id) return null;
  if (item.kind === "track" && item.video_type) {
    videoTypeCache[item.id] = item.video_type;
    trimCache(videoTypeCache, VIDEO_TYPE_CACHE_MAX);
  }
  return {
    id: item.id,
    name: item.name || "",
    artists: item.artists || "",
    subtitle: item.subtitle || "",
    album_name: item.album_name || "",
    album_type: item.album_type || "",
    release_date: item.release_date || "",
    duration_ms: item.duration_ms || 0,
    cover_url: item.images || "",
    images: item.images || "",
    item_type: item.kind || "track"
  };
}

function shelfMoreEndpoint(hdr) {
  var be = hdr && hdr.moreContentButton &&
    hdr.moreContentButton.buttonRenderer &&
    hdr.moreContentButton.buttonRenderer.navigationEndpoint &&
    hdr.moreContentButton.buttonRenderer.navigationEndpoint.browseEndpoint;
  if (!be || !be.browseId) return { browseId: "", params: "" };
  return { browseId: be.browseId, params: be.params || "" };
}

function collectRawHomeShelves(data, outMap) {
  var shelves = findAll(data, "musicCarouselShelfRenderer");
  for (var s = 0; s < shelves.length; s++) {
    var shelf = shelves[s];
    var hdr = shelf.header && shelf.header.musicCarouselShelfBasicHeaderRenderer;
    var title = hdr ? textOf(hdr.title).trim() : "";
    if (!title) continue;
    var key = title.toLowerCase();
    if (outMap[key]) continue;
    var contents = shelf.contents || [];
    var items = [];
    for (var i = 0; i < contents.length; i++) {
      var entry = contents[i];
      var parsed = null;
      if (entry.musicResponsiveListItemRenderer) {
        parsed = parseRow(entry.musicResponsiveListItemRenderer);
      } else if (entry.musicTwoRowItemRenderer) {
        parsed = parseTwoRow(entry.musicTwoRowItemRenderer);
      }
      if (!parsed) continue;
      items.push(parsed);
    }
    if (items.length) {
      outMap[key] = {
        title: title,
        more: shelfMoreEndpoint(hdr),
        items: items
      };
    }
  }
}

function findRawShelf(map, regex) {
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length; i++) {
    if (regex.test(keys[i])) return map[keys[i]];
  }
  return null;
}

function shuffleInPlace(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

var artistIdCache = {};

function splitArtistNames(raw) {
  var s = String(raw || "").trim();
  if (!s) return [];
  var parts = s.split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b)\s*/i);
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var name = parts[i].trim().toLowerCase();
    if (name.length >= 2) out.push(name);
  }
  return out;
}

function makeLowerSet(arr) {
  var map = {};
  if (!Array.isArray(arr)) return map;
  for (var i = 0; i < arr.length; i++) {
    var val = String(arr[i] || "").trim().toLowerCase();
    if (val) map[val] = 1;
  }
  return map;
}

function makeExactSet(arr) {
  var map = {};
  if (!Array.isArray(arr)) return map;
  for (var i = 0; i < arr.length; i++) {
    var val = String(arr[i] || "").trim();
    if (val) map[val] = 1;
  }
  return map;
}

function isSuppressedArtist(artistStr, dislikedArtistsMap) {
  if (!dislikedArtistsMap) return false;
  var names = splitArtistNames(artistStr);
  for (var i = 0; i < names.length; i++) {
    if (dislikedArtistsMap[names[i]]) return true;
  }
  return false;
}

function artistAffinityBonus(artistStr, topArtistRanks) {
  if (!topArtistRanks) return 0;
  var best = 0;
  var names = splitArtistNames(artistStr);
  for (var i = 0; i < names.length; i++) {
    var rank = topArtistRanks[names[i]];
    if (rank !== undefined) {
      var bonus = Math.max(3, 8 - rank);
      if (bonus > best) best = bonus;
    }
  }
  return best;
}

function resolveArtistIdByName(name) {
  var trimmed = String(name || "").trim();
  if (!trimmed) return "";
  var key = regionCode() + "|" + trimmed.toLowerCase();
  if (artistIdCache[key] !== undefined) return artistIdCache[key];
  var found = "";
  try {
    var data = innertube("search", {
      query: trimmed,
      params: "EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D"
    });
    var rows = findAll(data, "musicResponsiveListItemRenderer");
    for (var i = 0; i < rows.length; i++) {
      var parsed = parseRow(rows[i]);
      if (parsed && parsed.kind === "artist" && parsed.id) {
        found = parsed.id;
        break;
      }
    }
  } catch (e) {
    if (settings.debug) log.debug("resolveArtistId failed (" + trimmed + "): " + e);
  }
  artistIdCache[key] = found;
  trimCache(artistIdCache, 100);
  return found;
}

function searchSeedFromQuery(query, dislikedIdsMap, dislikedArtistsMap) {
  var q = String(query || "").trim();
  if (!q) return "";
  try {
    var data = innertube("search", {
      query: q,
      params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
    });
    var rows = findAll(data, "musicResponsiveListItemRenderer");
    for (var i = 0; i < rows.length; i++) {
      var parsed = parseRow(rows[i]);
      if (!parsed || parsed.kind !== "track" || !isOfficialSong(parsed)) continue;
      if (dislikedIdsMap[parsed.id]) continue;
      if (isSuppressedArtist(parsed.artists, dislikedArtistsMap)) continue;
      return parsed.id;
    }
  } catch (e) {
    if (settings.debug) log.debug("search seed failed (" + q + "): " + e);
  }
  return "";
}

function fetchSeedMixTracks(seedIds, forceRefresh, dislikedIdsMap, dislikedArtistsMap, skipSeedsMap) {
  var out = [];
  var seen = {};
  if (!Array.isArray(seedIds) || !seedIds.length) return out;
  var fresh = [];
  var reused = [];
  for (var i = 0; i < seedIds.length; i++) {
    var sid = String(seedIds[i] || "").trim();
    if (!sid || seen[sid] || (dislikedIdsMap && dislikedIdsMap[sid])) continue;
    seen[sid] = 1;
    if (forceRefresh && skipSeedsMap && skipSeedsMap[sid]) reused.push(sid);
    else fresh.push(sid);
  }
  if (forceRefresh) {
    shuffleInPlace(fresh);
    shuffleInPlace(reused);
  }
  var candidates = fresh.concat(reused);
  if (!candidates.length) return out;
  var picked = candidates.slice(0, 3);
  if (forceRefresh) {
    for (var ps = 0; ps < picked.length; ps++) {
      recentHomeSeeds[picked[ps]] = Date.now();
    }
    trimRingMap(recentHomeSeeds, Math.max(4, Math.min(8, candidates.length - 2)));
  }
  var outSeen = {};
  for (var p = 0; p < picked.length; p++) {
    var seed = picked[p];
    outSeen[seed] = 1;
    try {
      var data = innertube("next", {
        videoId: seed,
        playlistId: "RDAMVM" + seed,
        isAudioOnly: true,
        enablePersistentPlaylistPanel: true,
        tunerSettingValue: "AUTOMIX_SETTING_NORMAL"
      }, CLIENTS.web_remix);
      var panels = findAll(data, "playlistPanelVideoRenderer");
      for (var k = 0; k < panels.length; k++) {
        var parsed = parsePanelVideo(panels[k]);
        if (!parsed || !parsed.id || outSeen[parsed.id]) continue;
        if (dislikedIdsMap && dislikedIdsMap[parsed.id]) continue;
        if (isSuppressedArtist(parsed.artists, dislikedArtistsMap)) continue;
        outSeen[parsed.id] = 1;
        parsed.kind = "track";
        parsed.video_type = "MUSIC_VIDEO_TYPE_ATV";
        parsed.subtitle = parsed.artists || "";
        parsed._fromSeed = true;
        out.push(parsed);
      }
    } catch (e) {
      if (settings.debug) log.debug("seed mix failed (" + seed + "): " + e);
    }
  }
  if (forceRefresh) shuffleInPlace(out);
  return out;
}

var recentHomeSongs = {};
var recentHomeAlbums = {};
var recentHomeSeeds = {};
var homeRefreshRound = 0;

function trimRingMap(map, maxEntries) {
  var keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  keys.sort(function (a, b) { return (map[a] || 0) - (map[b] || 0); });
  var excess = keys.length - maxEntries;
  for (var i = 0; i < excess; i++) delete map[keys[i]];
}

function searchFreshHomeTracks(query, dislikedIdsMap, dislikedArtistsMap, maxCount) {
  var out = [];
  var q = String(query || "").trim();
  if (!q) return out;
  var limit = maxCount || 20;
  try {
    var data = innertube("search", {
      query: q,
      params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
    });
    var rows = findAll(data, "musicResponsiveListItemRenderer");
    var seen = {};
    for (var i = 0; i < rows.length && out.length < limit; i++) {
      var parsed = parseRow(rows[i]);
      if (!parsed || parsed.kind !== "track" || !parsed.id || seen[parsed.id]) continue;
      if (!isOfficialSong(parsed)) continue;
      if (dislikedIdsMap && dislikedIdsMap[parsed.id]) continue;
      if (isSuppressedArtist(parsed.artists, dislikedArtistsMap)) continue;
      seen[parsed.id] = 1;
      parsed.video_type = "MUSIC_VIDEO_TYPE_ATV";
      parsed.subtitle = parsed.artists || "";
      parsed._fromSeed = true;
      out.push(parsed);
    }
  } catch (e) {
    if (settings.debug) log.debug("fresh home search failed (" + q + "): " + e);
  }
  return out;
}

function albumDisplayType(label, fallbackCarouselTitle) {
  var l = String(label || "").trim().toLowerCase();
  if (l === "ep" || l.indexOf("ep") === 0) return { key: "ep", text: "EP" };
  if (l === "single" || l.indexOf("single") === 0) return { key: "single", text: "Single" };
  if (l === "album" || l.indexOf("album") === 0) return { key: "album", text: "Album" };
  var ct = String(fallbackCarouselTitle || "").toLowerCase();
  if (ct.indexOf("single") >= 0) return { key: "single", text: "Single" };
  if (ct.indexOf("ep") >= 0) return { key: "ep", text: "EP" };
  return { key: "album", text: "Album" };
}

function fetchAlbumsFromArtists(artistIds, excludeIds, maxItems, dislikedArtistsMap) {
  var perArtist = [];
  var seen = {};
  for (var ex in excludeIds) {
    if (Object.prototype.hasOwnProperty.call(excludeIds, ex)) seen[ex] = 1;
  }
  var limitArtists = Math.min(artistIds.length, 6);
  for (var a = 0; a < limitArtists; a++) {
    var artistId = artistIds[a];
    var bucket = [];
    try {
      var data = browse(artistId);
      var header = browseHeader(data);
      var artistName = headerTitle(header).trim();
      if (!artistName || /^various artists$/i.test(artistName)) continue;
      if (isSuppressedArtist(artistName, dislikedArtistsMap)) continue;
      var carousels = findAll(data, "musicCarouselShelfRenderer");
      var albumsList = [];
      var singlesList = [];
      for (var c = 0; c < carousels.length; c++) {
        var hdr = carousels[c].header && carousels[c].header.musicCarouselShelfBasicHeaderRenderer;
        var st = hdr ? textOf(hdr.title).trim() : "";
        var stLower = st.toLowerCase();
        var isAlbumsShelf = stLower === "albums";
        var isSinglesShelf = stLower === "singles & eps" || stLower === "eps" || stLower === "singles";
        if (!isAlbumsShelf && !isSinglesShelf) continue;
        var contents = carousels[c].contents || [];
        for (var i = 0; i < contents.length; i++) {
          var renderer = contents[i].musicTwoRowItemRenderer;
          if (!renderer) continue;
          var parsed = parseTwoRow(renderer);
          if (!parsed || parsed.kind !== "album" || !parsed.id || seen[parsed.id]) continue;
          var typeInfo = albumDisplayType(parsed.label, st);
          var item = {
            kind: "album",
            id: parsed.id,
            name: parsed.name,
            artists: artistName,
            subtitle: typeInfo.text + " • " + artistName,
            album_name: parsed.name,
            album_type: typeInfo.key,
            release_date: parsed.release_date,
            images: parsed.images
          };
          if (typeInfo.key === "album" || typeInfo.key === "ep") albumsList.push(item);
          else singlesList.push(item);
        }
      }
      var merged = albumsList.concat(singlesList);
      for (var m = 0; m < merged.length && bucket.length < 6; m++) {
        if (seen[merged[m].id]) continue;
        seen[merged[m].id] = 1;
        bucket.push(merged[m]);
      }
    } catch (e) {
      if (settings.debug) log.debug("artist albums skipped (" + artistId + "): " + e);
    }
    if (bucket.length) perArtist.push(bucket);
  }

  // Round-robin across artists for variety (matching YT Music's "Albums for you").
  var out = [];
  for (var round = 0; round < 6 && out.length < maxItems; round++) {
    for (var b = 0; b < perArtist.length && out.length < maxItems; b++) {
      if (round < perArtist[b].length) out.push(perArtist[b][round]);
    }
  }
  return out;
}

function parseTasteProfile(seedOrProfile) {
  var seedIds = [];
  var topArtists = [];
  var dislikedIds = [];
  var dislikedArtists = [];
  var searchQueries = [];
  var excludeTrackIds = [];
  var excludeAlbumIds = [];
  var refreshRound = 0;
  if (Array.isArray(seedOrProfile)) {
    seedIds = seedOrProfile.slice();
  } else if (seedOrProfile && typeof seedOrProfile === "object") {
    if (Array.isArray(seedOrProfile.seedIds)) seedIds = seedOrProfile.seedIds.slice();
    if (Array.isArray(seedOrProfile.topArtists)) topArtists = seedOrProfile.topArtists.slice();
    if (Array.isArray(seedOrProfile.dislikedIds)) dislikedIds = seedOrProfile.dislikedIds;
    if (Array.isArray(seedOrProfile.dislikedArtists)) dislikedArtists = seedOrProfile.dislikedArtists;
    if (Array.isArray(seedOrProfile.searchQueries)) searchQueries = seedOrProfile.searchQueries;
    if (Array.isArray(seedOrProfile.excludeTrackIds)) excludeTrackIds = seedOrProfile.excludeTrackIds;
    if (Array.isArray(seedOrProfile.excludeAlbumIds)) excludeAlbumIds = seedOrProfile.excludeAlbumIds;
    if (typeof seedOrProfile.refreshRound === "number") refreshRound = seedOrProfile.refreshRound;
  }
  var topArtistRanks = {};
  for (var i = 0; i < topArtists.length; i++) {
    var tan = String(topArtists[i] || "").trim().toLowerCase();
    if (tan && topArtistRanks[tan] === undefined) topArtistRanks[tan] = i;
  }
  return {
    seedIds: seedIds,
    topArtists: topArtists,
    topArtistRanks: topArtistRanks,
    dislikedIdsMap: makeExactSet(dislikedIds),
    dislikedArtistsMap: makeLowerSet(dislikedArtists),
    searchQueries: searchQueries,
    excludeTrackMap: makeExactSet(excludeTrackIds),
    excludeAlbumMap: makeExactSet(excludeAlbumIds),
    refreshRound: refreshRound
  };
}

/* Official YouTube Music FEmusic_moods_and_genres_category params (gl=IN). */
var LANGUAGE_CATEGORY_PARAMS = {
  hindi: "ggMPOg1uX2ZvbzNJMzJwRkFT",
  punjabi: "ggMPOg1uX1ZKNkRodjF2YWxv",
  tamil: "ggMPOg1uX2p2emtjU3J3ZVFB",
  telugu: "ggMPOg1uX0syaEVmTXhSOVl6",
  malayalam: "ggMPOg1uX050dDRiSWN3R1ZN",
  kannada: "ggMPOg1uX29zOEp0MzY3djA5",
  bengali: "ggMPOg1uX1ZEZzBvYUp0TGNI",
  marathi: "ggMPOg1uX2Y4V2dyOWVRUHZm"
};

function getLanguageFeed(language, forceRefresh, tasteProfile) {
  var lang = String(language || "").trim();
  var key = lang.toLowerCase();
  if (!key) return { language: lang, songs: [], albums: [] };
  var profile = tasteProfile ? parseTasteProfile(tasteProfile) : parseTasteProfile(null);
  var songsRaw = [];
  var songSeen = {};

  function pushSongRaw(parsed) {
    if (!parsed || parsed.kind !== "track" || !parsed.id) return;
    if (!isOfficialSong(parsed)) return;
    if (songSeen[parsed.id]) return;
    if (profile.dislikedIdsMap[parsed.id]) return;
    if (isSuppressedArtist(parsed.artists, profile.dislikedArtistsMap)) return;
    songSeen[parsed.id] = 1;
    songsRaw.push(parsed);
  }

  var catParams = LANGUAGE_CATEGORY_PARAMS[key] || "";
  if (catParams) {
    try {
      var data = browse("FEmusic_moods_and_genres_category", catParams);
      var shelves = findAll(data, "musicCarouselShelfRenderer");
      for (var s = 0; s < shelves.length; s++) {
        var hdr = shelves[s].header && shelves[s].header.musicCarouselShelfBasicHeaderRenderer;
        var st = hdr ? textOf(hdr.title).trim().toLowerCase() : "";
        if (/video|podcast|episode/.test(st)) continue;
        var contents = shelves[s].contents || [];
        for (var i = 0; i < contents.length; i++) {
          if (contents[i].musicResponsiveListItemRenderer) {
            pushSongRaw(parseRow(contents[i].musicResponsiveListItemRenderer));
          }
        }
      }
    } catch (e) {
      if (settings.debug) log.warn("getLanguageFeed category failed (" + lang + "): " + e);
    }
  }

  // Languages without a dedicated category button in gl=IN (e.g. Odia, English),
  // or fallback if category returned few tracks: YT Music song search + RDAMVM radio.
  if (songsRaw.length < 12) {
    var queries = key === "english"
      ? ["popular english songs", "english pop hits"]
      : ["latest " + lang + " songs", lang + " hit songs"];
    for (var qi = 0; qi < queries.length; qi++) {
      try {
        var sPayload = {
          query: queries[qi],
          params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
        };
        if (key === "english") {
          sPayload.context = {
            client: {
              clientName: CLIENTS.web_remix.name,
              clientVersion: CLIENTS.web_remix.version,
              hl: "en",
              gl: "US"
            }
          };
          var sResp = http.post(
            CLIENTS.web_remix.host + "/youtubei/v1/search?prettyPrint=false",
            JSON.stringify(sPayload),
            {
              "Content-Type": "application/json",
              "User-Agent": CLIENTS.web_remix.ua,
              "X-Youtube-Client-Name": CLIENTS.web_remix.id,
              "X-Youtube-Client-Version": CLIENTS.web_remix.version
            }
          );
          if (sResp && sResp.ok) {
            var sJson = JSON.parse(sResp.body);
            var erows = findAll(sJson, "musicResponsiveListItemRenderer");
            for (var eri = 0; eri < erows.length; eri++) {
              pushSongRaw(parseRow(erows[eri]));
            }
          }
        } else {
          var sdata = innertube("search", sPayload);
          var rows = findAll(sdata, "musicResponsiveListItemRenderer");
          for (var ri = 0; ri < rows.length; ri++) {
            pushSongRaw(parseRow(rows[ri]));
          }
        }
      } catch (e2) {
        if (settings.debug) log.debug("language search skipped: " + e2);
      }
    }
  }

  // Supplement with YT Music RDAMVM radio from top language track (freshness + taste).
  if (songsRaw.length > 0 && songsRaw.length < 36) {
    var radioSeed = forceRefresh && songsRaw.length > 3
      ? songsRaw[Math.floor(Math.random() * Math.min(5, songsRaw.length))].id
      : songsRaw[0].id;
    var radioTracks = fetchSeedMixTracks(
      [radioSeed],
      forceRefresh,
      profile.dislikedIdsMap,
      profile.dislikedArtistsMap
    );
    for (var rti = 0; rti < radioTracks.length; rti++) pushSongRaw(radioTracks[rti]);
  }

  // Taste-rank songs while preserving YT Music's discovery mix.
  var hasTaste = Object.keys(profile.topArtistRanks).length > 0;
  var songsOut = [];
  if (hasTaste || forceRefresh) {
    var scored = songsRaw.map(function (it, idx) {
      var base = hasTaste ? artistAffinityBonus(it.artists, profile.topArtistRanks) : 0;
      var jitter = forceRefresh ? Math.random() * 4.5 : 0;
      // Preserve YT Music's chart ordering when taste bonus ties.
      var orderScore = forceRefresh ? 0 : Math.max(0, 2.5 - idx * 0.05);
      return { item: it, score: base + jitter + orderScore, idx: idx };
    });
    scored.sort(function (a, b) {
      return (b.score - a.score) || (a.idx - b.idx);
    });
    songsRaw = scored.map(function (x) { return x.item; });
  }
  for (var si = 0; si < songsRaw.length && songsOut.length < 40; si++) {
    var fmt = formatFeedItem(songsRaw[si]);
    if (fmt) songsOut.push(fmt);
  }

  // Albums from top distinct artists inside this language feed (fast: max 3 artists).
  var artistIds = [];
  var artistSeen = {};
  for (var ai = 0; ai < songsRaw.length && artistIds.length < 4; ai++) {
    if (isSuppressedArtist(songsRaw[ai].artists, profile.dislikedArtistsMap)) continue;
    var ids = songsRaw[ai].artist_ids || [];
    for (var j = 0; j < ids.length; j++) {
      if (!ids[j] || artistSeen[ids[j]]) continue;
      artistSeen[ids[j]] = 1;
      artistIds.push(ids[j]);
    }
  }
  if (forceRefresh && artistIds.length > 2) shuffleInPlace(artistIds);
  var rawAlbums = artistIds.length
    ? fetchAlbumsFromArtists(artistIds.slice(0, 3), {}, 10, profile.dislikedArtistsMap)
    : [];
  var albumsOut = [];
  var albKeys = {};
  for (var bi = 0; bi < rawAlbums.length; bi++) {
    var alb = rawAlbums[bi];
    var ak = (alb.name || "").trim().toLowerCase() + "|" + (alb.artists || "").trim().toLowerCase();
    if (albKeys[ak]) continue;
    albKeys[ak] = 1;
    var af = formatFeedItem(alb);
    if (af) albumsOut.push(af);
  }

  return {
    language: lang,
    songs: songsOut,
    albums: albumsOut
  };
}

function getNewReleases(browseId, params, tasteProfile) {
  var bid = browseId || "FEmusic_new_releases_albums";
  var prm = params || "ggMEgALSAg%3D%3D";
  var profile = tasteProfile ? parseTasteProfile(tasteProfile) : null;
  var scored = [];
  var seen = {};
  var seenKeys = {};
  try {
    var data = browse(bid, prm);
    var twoRows = findAll(data, "musicTwoRowItemRenderer");
    for (var i = 0; i < twoRows.length; i++) {
      var parsed = parseTwoRow(twoRows[i]);
      if (!parsed || !parsed.id) continue;
      if (parsed.kind !== "album") continue;
      if (seen[parsed.id]) continue;
      if (profile && isSuppressedArtist(parsed.artists, profile.dislikedArtistsMap)) continue;
      var key = (parsed.name || "").trim().toLowerCase() + "|" +
        (parsed.artists || "").trim().toLowerCase();
      if (seenKeys[key]) continue;
      seen[parsed.id] = 1;
      seenKeys[key] = 1;
      var formatted = formatFeedItem(parsed);
      if (formatted) {
        scored.push({
          fmt: formatted,
          bonus: profile ? artistAffinityBonus(parsed.artists, profile.topArtistRanks) : 0,
          idx: i
        });
      }
    }
  } catch (e) {
    log.warn("getNewReleases failed: " + e);
  }
  if (profile && Object.keys(profile.topArtistRanks).length) {
    scored.sort(function (a, b) { return (b.bonus - a.bonus) || (a.idx - b.idx); });
  }
  return {
    title: "New releases",
    items: scored.map(function (x) { return x.fmt; })
  };
}

function getHomeFeed(forceRefresh, seedOrProfile) {
  if (forceRefresh) {
    searchCache = {};
    homeRefreshRound++;
  }

  var profile = parseTasteProfile(seedOrProfile);
  var round = Math.max(homeRefreshRound, profile.refreshRound || 0);
  var seedIds = profile.seedIds;
  var topArtists = profile.topArtists;
  var searchQueries = profile.searchQueries;
  var dislikedIdsMap = profile.dislikedIdsMap;
  var dislikedArtistsMap = profile.dislikedArtistsMap;
  var topArtistRanks = profile.topArtistRanks;

  var shownTracks = {};
  var shownAlbums = {};
  if (forceRefresh) {
    for (var et in profile.excludeTrackMap) {
      if (Object.prototype.hasOwnProperty.call(profile.excludeTrackMap, et)) shownTracks[et] = 1;
    }
    for (var rt in recentHomeSongs) {
      if (Object.prototype.hasOwnProperty.call(recentHomeSongs, rt)) shownTracks[rt] = 1;
    }
    for (var ea in profile.excludeAlbumMap) {
      if (Object.prototype.hasOwnProperty.call(profile.excludeAlbumMap, ea)) shownAlbums[ea] = 1;
    }
    for (var ra in recentHomeAlbums) {
      if (Object.prototype.hasOwnProperty.call(recentHomeAlbums, ra)) shownAlbums[ra] = 1;
    }
  }

  var rawMap = {};
  var seenTokens = {};
  try {
    var data = browse("FEmusic_home");
    collectRawHomeShelves(data, rawMap);

    // Walk all FEmusic_home continuation pages (New releases lives on page 3-4).
    var cont = searchNextToken(data);
    var page = 1;
    while (cont && !seenTokens[cont] && page < 6) {
      seenTokens[cont] = 1;
      page++;
      try {
        var nextPage = innertube("browse", { continuation: cont }, CLIENTS.web_remix);
        collectRawHomeShelves(nextPage, rawMap);
        cont = searchNextToken(nextPage);
      } catch (e2) {
        if (settings.debug) log.debug("home continuation p" + page + " skipped: " + e2);
        break;
      }
    }
  } catch (e) {
    log.warn("getHomeFeed failed: " + e);
  }

  // Cold-start taste boost: if user searched before playing enough songs,
  // seed RDAMVM radio from the most recent search query.
  if (seedIds.length < 2 && searchQueries.length) {
    var qSeed = searchSeedFromQuery(searchQueries[0], dislikedIdsMap, dislikedArtistsMap);
    if (qSeed && seedIds.indexOf(qSeed) < 0) seedIds.push(qSeed);
  }

  // 1. Song mixes (taste-ranked blend of YT Music RDAMVM radio + FEmusic_home).
  var ytSongMixShelf = findRawShelf(rawMap, /song mix/) ||
    findRawShelf(rawMap, /quick pick/);
  var ytTrendingShelf = findRawShelf(rawMap, /trending songs?/);
  var ytSongMixTracks = [];
  if (ytSongMixShelf) {
    for (var sm = 0; sm < ytSongMixShelf.items.length; sm++) {
      var smItem = ytSongMixShelf.items[sm];
      if (smItem.kind !== "track" || !isOfficialSong(smItem)) continue;
      if (dislikedIdsMap[smItem.id]) continue;
      if (isSuppressedArtist(smItem.artists, dislikedArtistsMap)) continue;
      smItem._baseScore = 4;
      ytSongMixTracks.push(smItem);
    }
  }
  var ytTrendingTracks = [];
  if (ytTrendingShelf) {
    for (var tr = 0; tr < ytTrendingShelf.items.length; tr++) {
      var trItem = ytTrendingShelf.items[tr];
      if (trItem.kind !== "track" || !isOfficialSong(trItem)) continue;
      if (dislikedIdsMap[trItem.id]) continue;
      if (isSuppressedArtist(trItem.artists, dislikedArtistsMap)) continue;
      trItem._baseScore = 1;
      ytTrendingTracks.push(trItem);
    }
  }
  if (forceRefresh) {
    shuffleInPlace(ytSongMixTracks);
    shuffleInPlace(ytTrendingTracks);
  }

  var seedTracks = fetchSeedMixTracks(
    seedIds,
    forceRefresh,
    dislikedIdsMap,
    dislikedArtistsMap,
    forceRefresh ? recentHomeSeeds : null
  );

  // On refresh, pull genuinely fresh candidates via taste artist / mood search
  // + a 2-hop RDAMVM radio expansion so repeated refreshes bring new songs
  // instead of recycling the same initial mix.
  var discoveryTracks = [];
  if (forceRefresh) {
    var moods = [
      "new hits",
      "romantic songs",
      "chill vibes",
      "latest songs",
      "feel good songs",
      "acoustic songs",
      "indie songs",
      "top songs"
    ];
    var qCandidates = [];
    for (var tqi = 0; tqi < topArtists.length; tqi++) {
      qCandidates.push(topArtists[tqi] + " " + moods[(round + tqi) % moods.length]);
      qCandidates.push(topArtists[tqi] + " songs");
    }
    for (var sqi = 0; sqi < searchQueries.length; sqi++) {
      qCandidates.push(searchQueries[sqi] + " similar songs");
    }
    qCandidates.push(moods[round % moods.length] + " " + regionCode());
    var freshQuery = qCandidates[round % qCandidates.length];
    discoveryTracks = searchFreshHomeTracks(
      freshQuery,
      dislikedIdsMap,
      dislikedArtistsMap,
      24
    );
    shuffleInPlace(discoveryTracks);

    // 2-hop radio from an unseen song in discovery/seed/home tracks.
    var hopPool = discoveryTracks.concat(seedTracks).concat(ytSongMixTracks);
    var hopSeed = "";
    for (var hi = 0; hi < hopPool.length; hi++) {
      var hc = hopPool[hi];
      if (!hc || !hc.id || shownTracks[hc.id] || recentHomeSeeds[hc.id]) continue;
      hopSeed = hc.id;
      break;
    }
    if (hopSeed) {
      var hopTracks = fetchSeedMixTracks(
        [hopSeed],
        true,
        dislikedIdsMap,
        dislikedArtistsMap,
        null
      );
      discoveryTracks = discoveryTracks.concat(hopTracks);
    }
  }

  var songMixes = [];
  if (seedTracks.length || discoveryTracks.length || Object.keys(topArtistRanks).length) {
    var pool = [];
    var poolSeen = {};
    function addCandidate(item, baseScore) {
      if (!item || !item.id || poolSeen[item.id]) return;
      poolSeen[item.id] = 1;
      var score = baseScore + artistAffinityBonus(item.artists, topArtistRanks);
      if (forceRefresh) score += Math.random() * 8;
      pool.push({
        item: item,
        score: score,
        seen: forceRefresh && !!shownTracks[item.id]
      });
    }
    for (var dt = 0; dt < discoveryTracks.length; dt++) addCandidate(discoveryTracks[dt], 11);
    for (var st = 0; st < seedTracks.length; st++) addCandidate(seedTracks[st], 10);
    for (var yt = 0; yt < ytSongMixTracks.length; yt++) addCandidate(ytSongMixTracks[yt], 4);
    for (var trk = 0; trk < ytTrendingTracks.length; trk++) addCandidate(ytTrendingTracks[trk], 1);

    pool.sort(function (a, b) {
      if (a.seen !== b.seen) return a.seen ? 1 : -1;
      return b.score - a.score;
    });

    // Hard unseen-first partitioning: keep taste/fresh balance from unseen songs
    // first, and only backfill from previously shown songs if < 24 unseen exist.
    var primaryCounts = {};
    var overflow = [];
    var seenBackfill = [];
    var songSeen = {};
    var discoveryIdx = 0;
    var tastePool = [];
    var freshPool = [];
    for (var pi = 0; pi < pool.length; pi++) {
      if (pool[pi].seen) {
        seenBackfill.push(pool[pi].item);
      } else if (pool[pi].item._fromSeed || artistAffinityBonus(pool[pi].item.artists, topArtistRanks) > 0) {
        tastePool.push(pool[pi].item);
      } else {
        freshPool.push(pool[pi].item);
      }
    }

    function tryPushSong(item, enforceCap) {
      if (!item || !item.id || songSeen[item.id] || songMixes.length >= 24) return false;
      var names = splitArtistNames(item.artists);
      var primary = names.length ? names[0] : "";
      if (enforceCap && primary && (primaryCounts[primary] || 0) >= 2) {
        overflow.push(item);
        return false;
      }
      if (primary) primaryCounts[primary] = (primaryCounts[primary] || 0) + 1;
      songSeen[item.id] = 1;
      var formatted = formatFeedItem(item);
      if (formatted) {
        songMixes.push(formatted);
        return true;
      }
      return false;
    }

    var ti = 0;
    while (songMixes.length < 24 && (ti < tastePool.length || discoveryIdx < freshPool.length)) {
      if (ti < tastePool.length) {
        tryPushSong(tastePool[ti++], true);
      }
      if (ti < tastePool.length && songMixes.length < 24) {
        tryPushSong(tastePool[ti++], true);
      }
      if (discoveryIdx < freshPool.length && songMixes.length < 24) {
        tryPushSong(freshPool[discoveryIdx++], true);
      }
    }
    for (var oi = 0; oi < overflow.length && songMixes.length < 24; oi++) {
      tryPushSong(overflow[oi], false);
    }
    if (forceRefresh && seenBackfill.length) {
      shuffleInPlace(seenBackfill);
      for (var sb = 0; sb < seenBackfill.length && songMixes.length < 24; sb++) {
        tryPushSong(seenBackfill[sb], false);
      }
    }
  } else {
    var coldSeen = {};
    var coldUnseen = [];
    var coldShown = [];
    var coldList = ytSongMixTracks.concat(ytTrendingTracks);
    if (forceRefresh) shuffleInPlace(coldList);
    for (var cj = 0; cj < coldList.length; cj++) {
      var ci0 = coldList[cj];
      if (!ci0 || !ci0.id || coldSeen[ci0.id]) continue;
      coldSeen[ci0.id] = 1;
      if (forceRefresh && shownTracks[ci0.id]) coldShown.push(ci0);
      else coldUnseen.push(ci0);
    }
    var coldOrdered = coldUnseen.concat(coldShown);
    for (var j = 0; j < coldOrdered.length && songMixes.length < 24; j++) {
      var cf = formatFeedItem(coldOrdered[j]);
      if (cf) songMixes.push(cf);
    }
  }
  var nowTs = Date.now();
  for (var rs = 0; rs < songMixes.length; rs++) {
    recentHomeSongs[songMixes[rs].id] = nowTs + rs;
  }
  trimRingMap(recentHomeSongs, 144);

  // 2. New releases (from FEmusic_home; keeps New Release Mix first, boosts taste matches).
  var nrShelf = findRawShelf(rawMap, /^new releases?$/);
  var nrMore = nrShelf ? nrShelf.more : { browseId: "", params: "" };
  var newReleases = [];
  var newReleaseIds = {};
  var newReleaseKeys = {};
  if (nrShelf) {
    var mixCard = null;
    var releaseCards = [];
    for (var nr = 0; nr < nrShelf.items.length; nr++) {
      var nrItem = nrShelf.items[nr];
      if (!nrItem || !nrItem.id || newReleaseIds[nrItem.id]) continue;
      var isNewReleaseMix = nrItem.kind === "playlist" &&
        /new release mix/i.test(nrItem.name || "");
      if (nrItem.kind !== "album" && !isNewReleaseMix) continue;
      if (!isNewReleaseMix && isSuppressedArtist(nrItem.artists, dislikedArtistsMap)) continue;
      var nrKey = (nrItem.name || "").trim().toLowerCase() + "|" +
        (nrItem.artists || "").trim().toLowerCase();
      if (!isNewReleaseMix && newReleaseKeys[nrKey]) continue;
      newReleaseIds[nrItem.id] = 1;
      if (!isNewReleaseMix) newReleaseKeys[nrKey] = 1;
      var nrFmt = formatFeedItem(nrItem);
      if (!nrFmt) continue;
      if (isNewReleaseMix && !mixCard) mixCard = nrFmt;
      else releaseCards.push({ fmt: nrFmt, bonus: artistAffinityBonus(nrItem.artists, topArtistRanks), idx: nr });
    }
    releaseCards.sort(function (a, b) {
      var aSeen = forceRefresh && !!shownAlbums[a.fmt.id];
      var bSeen = forceRefresh && !!shownAlbums[b.fmt.id];
      if (aSeen !== bSeen) return aSeen ? 1 : -1;
      if (forceRefresh) return (b.bonus + Math.random() * 6) - (a.bonus + Math.random() * 6);
      return (b.bonus - a.bonus) || (a.idx - b.idx);
    });
    if (mixCard) newReleases.push(mixCard);
    for (var rc = 0; rc < releaseCards.length && newReleases.length < 16; rc++) {
      newReleases.push(releaseCards[rc].fmt);
    }
  }
  if (!newReleases.length || (forceRefresh && newReleases.length < 10)) {
    var fallbackNr = getNewReleases("FEmusic_new_releases_albums", "ggMEgALSAg%3D%3D");
    var nrExtra = [];
    for (var fn = 0; fn < fallbackNr.items.length; fn++) {
      var fItem = fallbackNr.items[fn];
      if (!fItem || !fItem.id || newReleaseIds[fItem.id]) continue;
      if (isSuppressedArtist(fItem.artists, dislikedArtistsMap)) continue;
      nrExtra.push(fItem);
    }
    if (forceRefresh) {
      nrExtra.sort(function (a, b) {
        var aSeen = !!shownAlbums[a.id];
        var bSeen = !!shownAlbums[b.id];
        if (aSeen !== bSeen) return aSeen ? 1 : -1;
        return Math.random() - 0.5;
      });
    }
    for (var fni = 0; fni < nrExtra.length && newReleases.length < 14; fni++) {
      newReleaseIds[nrExtra[fni].id] = 1;
      newReleases.push(nrExtra[fni]);
    }
  }

  // 3. Albums for you (top affinity artists first, then RDAMVM artists, then Song mixes artists).
  var ytAlbumsShelf = findRawShelf(rawMap, /albums? for you/);
  var albumsForYou = [];
  var albumSeen = {};
  for (var nri in newReleaseIds) {
    if (Object.prototype.hasOwnProperty.call(newReleaseIds, nri)) albumSeen[nri] = 1;
  }
  if (ytAlbumsShelf) {
    for (var ya = 0; ya < ytAlbumsShelf.items.length && albumsForYou.length < 16; ya++) {
      var yaItem = ytAlbumsShelf.items[ya];
      if (!yaItem || yaItem.kind !== "album" || !yaItem.id || albumSeen[yaItem.id]) continue;
      if (isSuppressedArtist(yaItem.artists, dislikedArtistsMap)) continue;
      albumSeen[yaItem.id] = 1;
      var yaFmt = formatFeedItem(yaItem);
      if (yaFmt) albumsForYou.push(yaFmt);
    }
  }
  if (albumsForYou.length < 10) {
    var artistIds = [];
    var artistSeen = {};
    function pushArtistId(aid) {
      if (!aid || artistSeen[aid]) return;
      artistSeen[aid] = 1;
      artistIds.push(aid);
    }
    function collectArtistIds(list) {
      for (var li = 0; li < list.length; li++) {
        if (isSuppressedArtist(list[li].artists, dislikedArtistsMap)) continue;
        var ids = list[li].artist_ids || [];
        for (var ai = 0; ai < ids.length; ai++) pushArtistId(ids[ai]);
      }
    }

    // Resolve up to 3 top-affinity artists by name (rotated on refresh).
    var tasteArtistsToResolve = topArtists.slice();
    if (forceRefresh && tasteArtistsToResolve.length > 2) {
      shuffleInPlace(tasteArtistsToResolve);
    }
    for (var ta = 0; ta < Math.min(tasteArtistsToResolve.length, 3); ta++) {
      var resolved = resolveArtistIdByName(tasteArtistsToResolve[ta]);
      if (resolved) pushArtistId(resolved);
    }

    collectArtistIds(discoveryTracks);
    collectArtistIds(seedTracks);
    collectArtistIds(ytSongMixTracks);
    if (forceRefresh && artistIds.length > 2) {
      shuffleInPlace(artistIds);
    }
    var derivedExclude = {};
    for (var ai0 in albumSeen) {
      if (Object.prototype.hasOwnProperty.call(albumSeen, ai0)) derivedExclude[ai0] = 1;
    }
    if (forceRefresh) {
      for (var sa0 in shownAlbums) {
        if (Object.prototype.hasOwnProperty.call(shownAlbums, sa0)) derivedExclude[sa0] = 1;
      }
    }
    var derivedAlbums = fetchAlbumsFromArtists(
      artistIds,
      derivedExclude,
      16 - albumsForYou.length,
      dislikedArtistsMap
    );
    if (forceRefresh && derivedAlbums.length + albumsForYou.length < 8) {
      var backfillAlbums = fetchAlbumsFromArtists(
        artistIds,
        albumSeen,
        16 - albumsForYou.length - derivedAlbums.length,
        dislikedArtistsMap
      );
      derivedAlbums = derivedAlbums.concat(backfillAlbums);
    }
    for (var da = 0; da < derivedAlbums.length; da++) {
      var dItem = derivedAlbums[da];
      if (!dItem || !dItem.id || albumSeen[dItem.id]) continue;
      albumSeen[dItem.id] = 1;
      var dFmt = formatFeedItem(dItem);
      if (dFmt) albumsForYou.push(dFmt);
    }
  }
  for (var ra1 = 0; ra1 < albumsForYou.length; ra1++) {
    recentHomeAlbums[albumsForYou[ra1].id] = nowTs + ra1;
  }
  for (var rn1 = 0; rn1 < newReleases.length; rn1++) {
    recentHomeAlbums[newReleases[rn1].id] = nowTs + rn1;
  }
  trimRingMap(recentHomeAlbums, 84);

  var shelvesOut = [];
  if (songMixes.length) {
    shelvesOut.push({
      title: "Song mixes",
      layout: "list",
      action: "play_all",
      items: songMixes
    });
  }
  if (albumsForYou.length) {
    shelvesOut.push({
      title: "Albums for you",
      layout: "carousel",
      action: "",
      items: albumsForYou
    });
  }
  if (newReleases.length) {
    shelvesOut.push({
      title: "New releases",
      layout: "carousel",
      action: "more",
      more_browse_id: nrMore.browseId || "FEmusic_new_releases_albums",
      more_params: nrMore.params || "ggMEgALSAg%3D%3D",
      items: newReleases
    });
  }
  return { shelves: shelvesOut, region: regionCode() };
}

function getLyrics(trackId) {
  if (!trackId) return { success: false, lyrics: "", source: "" };
  if (lyricsCache[trackId]) return lyricsCache[trackId];
  try {
    var nxt = innertube("next", { videoId: trackId }, CLIENTS.web_remix);
    var tabs = findAll(nxt, "tabRenderer");
    var lyricsId = "";
    for (var i = 0; i < tabs.length; i++) {
      var tabTitle = String(tabs[i].title || "").toLowerCase();
      if (tabTitle === "lyrics") {
        var ep = tabs[i].endpoint && tabs[i].endpoint.browseEndpoint;
        if (ep && ep.browseId) {
          lyricsId = ep.browseId;
          break;
        }
      }
    }
    if (!lyricsId) {
      return { success: false, lyrics: "", source: "" };
    }
    var page = innertube("browse", { browseId: lyricsId }, CLIENTS.web_remix);
    var descs = findAll(page, "musicDescriptionShelfRenderer");
    if (descs.length) {
      var text = textOf(descs[0].description).trim();
      var footer = textOf(descs[0].footer).trim();
      if (text) {
        var result = { success: true, lyrics: text, source: footer || "YouTube Music" };
        lyricsCache[trackId] = result;
        trimCache(lyricsCache, LYRICS_CACHE_MAX);
        return result;
      }
    }
  } catch (e) {
    if (settings.debug) log.warn("getLyrics failed: " + e);
  }
  return { success: false, lyrics: "", source: "" };
}

/* ============================================================================
 * Browse: album, artist, playlist
 * ==========================================================================*/

function browse(id, params) {
  var body = { browseId: id };
  if (params) body.params = params;
  return innertube("browse", body);
}

function browseHeader(data) {
  return firstOf(findAll(data, "musicResponsiveHeaderRenderer")) ||
    firstOf(findAll(data, "musicDetailHeaderRenderer")) ||
    firstOf(findAll(data, "musicImmersiveHeaderRenderer")) ||
    firstOf(findAll(data, "musicEditablePlaylistDetailHeaderRenderer")) ||
    null;
}

function unwrapHeader(header) {
  if (!header) return null;
  if (header.header) {
    return header.header.musicDetailHeaderRenderer ||
      header.header.musicResponsiveHeaderRenderer ||
      header;
  }
  return header;
}

function headerThumbnail(header) {
  var target = unwrapHeader(header);
  if (!target) return "";
  // Strictly use the primary artwork; never walk straplineThumbnail (artist avatar)
  // or facepile (playlist creator avatars).
  if (target.thumbnail) return pickThumbnail(target.thumbnail);
  if (target.foregroundThumbnail) return pickThumbnail(target.foregroundThumbnail);
  return "";
}

function headerTitle(header) {
  var target = unwrapHeader(header);
  if (!target) return "";
  return textOf(target.title);
}

function headerArtists(header) {
  var target = unwrapHeader(header);
  if (!target) return "";
  var strapline = textOf(target.straplineTextOne);
  if (strapline) return strapline;
  var parts = textOf(target.subtitle).split(" • ");
  if (parts.length > 1 && /^(album|single|ep)$/i.test((parts[0] || "").trim())) return parts[1];
  return "";
}

function headerSubtitle(header) {
  var target = unwrapHeader(header);
  return target ? textOf(target.subtitle) : "";
}

function getAlbum(albumId) {
  var data = browse(albumId);
  var header = browseHeader(data);
  var trackScope = firstOf(findAll(data, "musicShelfRenderer")) || data;
  var tracks = collectTracks(trackScope, true);
  if (!tracks.length && trackScope !== data) {
    tracks = collectTracks(data, true);
  }
  var subtitle = headerSubtitle(header);
  var image = headerThumbnail(header);
  var name = headerTitle(header) || (tracks[0] ? tracks[0].album_name : "");
  var albumArtists = headerArtists(header) || (tracks[0] ? tracks[0].artists : "");

  for (var i = 0; i < tracks.length; i++) {
    if (!tracks[i].album_name) tracks[i].album_name = name;
    if (!tracks[i].artists && albumArtists) tracks[i].artists = albumArtists;
    if (!tracks[i].images) tracks[i].images = image;
  }

  return {
    id: albumId,
    name: name,
    artists: albumArtists,
    release_date: yearFromText(subtitle),
    total_tracks: tracks.length,
    images: image,
    cover_url: image,
    album_type: albumTypeFromLabel(subtitle || "album"),
    tracks: tracks,
    provider_id: EXT_ID
  };
}

function getArtist(artistId) {
  var data = browse(artistId);
  var header = browseHeader(data);
  var name = headerTitle(header);
  var image = headerThumbnail(header);

  var albums = [];
  var seen = {};
  var carousels = findAll(data, "musicCarouselShelfRenderer");

  for (var c = 0; c < carousels.length; c++) {
    var contents = carousels[c].contents || [];
    for (var i = 0; i < contents.length; i++) {
      var renderer = contents[i].musicTwoRowItemRenderer;
      if (!renderer) continue;
      var parsed = parseTwoRow(renderer);
      if (!parsed || parsed.kind !== "album") continue;
      if (seen[parsed.id]) continue;
      seen[parsed.id] = true;
      albums.push({
        id: parsed.id,
        name: parsed.name,
        artists: name,
        cover_url: parsed.images,
        images: parsed.images,
        release_date: parsed.release_date,
        total_tracks: 0,
        album_type: parsed.album_type || "album",
        provider_id: EXT_ID
      });
    }
  }

  var topSongs = [];
  var seenSongs = {};
  var shelves = findAll(data, "musicShelfRenderer");
  for (var s = 0; s < shelves.length; s++) {
    var shelfTracks = collectTracks(shelves[s]);
    for (var st = 0; st < shelfTracks.length; st++) {
      var song = shelfTracks[st];
      if (!song || !song.id || seenSongs[song.id]) continue;
      seenSongs[song.id] = true;
      if (!song.artists) song.artists = name;
      topSongs.push(song);
    }
  }

  return {
    id: artistId,
    name: name,
    image_url: image,
    images: image,
    top_songs: topSongs,
    albums: albums,
    provider_id: EXT_ID
  };
}

/* Continuation token inside a track shelf (long playlists). */
function shelfContinuation(data) {
  var shelves = findAll(data, "musicPlaylistShelfRenderer")
    .concat(findAll(data, "musicShelfRenderer"))
    .concat(findAll(data, "musicPlaylistShelfContinuation"))
    .concat(findAll(data, "musicShelfContinuation"));

  for (var i = 0; i < shelves.length; i++) {
    var token = null;
    walk(shelves[i], function (obj) {
      if (!token && typeof obj.continuation === "string" && obj.continuation) token = obj.continuation;
    });
    if (token) return token;
  }
  return null;
}

function getPlaylist(playlistId) {
  var data = browse(playlistId);
  var header = browseHeader(data);
  var tracks = [];
  var seenIds = {};

  function appendUnique(list) {
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || !t.id || seenIds[t.id]) continue;
      seenIds[t.id] = true;
      tracks.push(t);
    }
  }

  var playlistScope = firstOf(findAll(data, "musicPlaylistShelfRenderer")) || data;
  appendUnique(collectTracks(playlistScope, true));

  var token = shelfContinuation(data);
  var seenTokens = {};
  var rounds = 0;
  while (token && !seenTokens[token] && rounds < 10 && tracks.length < 500) {
    seenTokens[token] = true;
    var next = null;
    try {
      next = innertube("browse", { continuation: token });
    } catch (e) {
      if (settings.debug) log.warn("continuation failed: " + e);
      break;
    }
    var more = collectTracks(next, true);
    appendUnique(more);
    token = shelfContinuation(next);
    rounds++;
  }

  var subtitle = headerSubtitle(header);
  var parts = subtitle.split(" • ");
  var name = headerTitle(header);
  var cover = headerThumbnail(header);

  for (var t = 0; t < tracks.length; t++) {
    tracks[t].track_number = t + 1;
    // Don't copy the playlist cover onto every track: individual songs have
    // their own artwork (resolved at play time).
    if (!tracks[t].album_name) tracks[t].album_name = name;
  }

  return {
    id: playlistId,
    name: name,
    owner: headerArtists(header) || (parts.length > 2 ? parts[1] : ""),
    cover_url: cover,
    images: cover,
    total_tracks: tracks.length,
    tracks: tracks,
    provider_id: EXT_ID
  };
}

/* ============================================================================
 * Track details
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
    images: "https://i.ytimg.com/vi/" + trackId + "/hqdefault.jpg"
  };

  // Public oEmbed endpoint: works without login or tokens.
  try {
    var response = http.get(
      "https://www.youtube.com/oembed?url=" +
      encodeURIComponent("https://www.youtube.com/watch?v=" + trackId) +
      "&format=json",
      {}
    );
    if (response && response.ok) {
      var info = JSON.parse(response.body);
      track.name = info.title || "";
      track.artists = String(info.author_name || "").replace(/ - Topic$/, "");
      track.images = info.thumbnail_url || track.images;
    }
  } catch (e) {
    if (settings.debug) log.debug("oEmbed failed: " + e);
  }

  // Player metadata is still returned when streaming is blocked.
  var details = playerDetails(trackId, CLIENTS.web_remix);
  if (details && details.videoDetails) {
    var vd = details.videoDetails;
    if (!track.name && vd.title) track.name = vd.title;
    if (!track.artists && vd.author) track.artists = String(vd.author).replace(/ - Topic$/, "");
    if (vd.lengthSeconds) track.duration_ms = parseInt(vd.lengthSeconds, 10) * 1000;
    var art = pickThumbnail(vd.thumbnail || vd);
    if (art) track.images = art;
  }

  if (!track.name) track.name = "YouTube track " + trackId;
  trackCache[trackId] = track;
  trimCache(trackCache, TRACK_CACHE_MAX);
  return track;
}

function enrichTrack(track) {
  if (!track || !track.id) return track;
  try {
    var details = playerDetails(track.id, CLIENTS.web_remix);
    if (details && details.videoDetails) {
      var vd = details.videoDetails;
      if (!track.duration_ms && vd.lengthSeconds) track.duration_ms = parseInt(vd.lengthSeconds, 10) * 1000;
      if (!track.artists && vd.author) track.artists = String(vd.author).replace(/ - Topic$/, "");
      var art = pickThumbnail(vd.thumbnail || vd);
      if (!track.images && art) track.images = art;
    }
  } catch (e) {
    if (settings.debug) log.debug("enrichTrack skipped: " + e);
  }
  return track;
}

/* ============================================================================
 * URL handling
 * ==========================================================================*/

function handleURL(url) {
  var parsed = parseUrl(url);
  var host = String(parsed.host || "").toLowerCase();
  var path = parsed.path || "";
  var query = parsed.query || "";

  var videoId = queryParam(query, "v");
  var listId = queryParam(query, "list");

  if (host.indexOf("youtu.be") >= 0) {
    videoId = path.replace(/^\//, "").split("/")[0];
  }

  var browseMatch = path.match(/\/browse\/([A-Za-z0-9_-]+)/);
  var channelMatch = path.match(/\/channel\/([A-Za-z0-9_-]+)/);

  try {
    if (videoId) {
      return { success: true, type: "track", track: getTrack(videoId) };
    }

    if (listId) {
      var playlist = getPlaylist(listId);
      return {
        success: true,
        type: "album",
        album: {
          id: playlist.id,
          name: playlist.name,
          artists: playlist.owner || "",
          total_tracks: playlist.tracks.length,
          images: playlist.cover_url,
          album_type: "playlist",
          tracks: playlist.tracks,
          provider_id: EXT_ID
        }
      };
    }

    if (browseMatch) {
      var browseId = browseMatch[1];
      if (browseId.indexOf("MPRE") === 0) {
        return { success: true, type: "album", album: getAlbum(browseId) };
      }
      if (browseId.indexOf("UC") === 0) {
        return { success: true, type: "artist", artist: getArtist(browseId) };
      }
      if (browseId.indexOf("VL") === 0 || browseId.indexOf("RD") === 0) {
        var pl = getPlaylist(browseId);
        return {
          success: true,
          type: "album",
          album: {
            id: pl.id,
            name: pl.name,
            artists: pl.owner || "",
            total_tracks: pl.tracks.length,
            images: pl.cover_url,
            album_type: "playlist",
            tracks: pl.tracks,
            provider_id: EXT_ID
          }
        };
      }
    }

    if (channelMatch) {
      return { success: true, type: "artist", artist: getArtist(channelMatch[1]) };
    }
  } catch (e) {
    return { success: false, error: String(e) };
  }

  return { success: false, error: "Unsupported URL: " + url };
}

/* ============================================================================
 * Download provider
 * ==========================================================================*/

function defaultQuality() {
  return "BEST";
}

function scoreCandidate(track, trackName, artistName) {
  var score = 0;
  try {
    if (typeof matching !== "undefined" && matching && matching.compareStrings) {
      score = matching.compareStrings(track.name || "", trackName || "");
    } else {
      var a = String(track.name || "").toLowerCase();
      var b = String(trackName || "").toLowerCase();
      if (a && b) {
        if (a === b) score = 1;
        else if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) score = 0.7;
      }
    }
    if (artistName && track.artists) {
      var trackArtist = String(track.artists).toLowerCase();
      var wantedArtist = String(artistName).toLowerCase();
      if (trackArtist.indexOf(wantedArtist) >= 0 || wantedArtist.indexOf(trackArtist) >= 0) score += 0.3;
    }
  } catch (e) {}
  return score;
}

function checkAvailability(isrc, trackName, artistName) {
  var queries = [];
  if (isrc) queries.push(isrc);
  if (trackName) queries.push(String(trackName) + " " + String(artistName || ""));

  for (var i = 0; i < queries.length; i++) {
    try {
      var results = searchTracks(queries[i], 5);
      if (results.length) {
        var best = results[0];
        var bestScore = -1;
        for (var j = 0; j < results.length; j++) {
          var score = scoreCandidate(results[j], trackName, artistName);
          if (score > bestScore) {
            bestScore = score;
            best = results[j];
          }
        }
        return { available: true, track_id: best.id, quality: defaultQuality() };
      }
    } catch (e) {
      if (settings.debug) log.warn("availability search failed: " + e);
    }
  }
  return { available: false };
}

function audioFormats(data) {
  if (!data || !data.streamingData) return [];
  var streaming = data.streamingData;
  var all = [];
  if (streaming.adaptiveFormats) all = all.concat(streaming.adaptiveFormats);
  if (streaming.formats) all = all.concat(streaming.formats);

  var out = [];
  for (var i = 0; i < all.length; i++) {
    var format = all[i];
    if (!format) continue;
    if (typeof format.url !== "string" || !format.url) continue; // signatureCipher needs a JS player we cannot run here
    var mime = String(format.mimeType || "");
    if (mime.indexOf("audio") !== 0) continue;
    out.push(format);
  }
  return out;
}

function chooseAudioFormat(formats, quality) {
  var best = null;
  for (var i = 0; i < formats.length; i++) {
    var format = formats[i];
    var mime = String(format.mimeType || "").toLowerCase();
    var isMp4 = mime.indexOf("mp4") >= 0 || mime.indexOf("m4a") >= 0;
    var isOpus = mime.indexOf("opus") >= 0 || mime.indexOf("webm") >= 0;

    if (quality === "M4A_128" && !isMp4) continue;
    if (quality === "OPUS_HIGH" && !isOpus) continue;

    var bitrate = format.bitrate || format.averageBitrate || 0;
    var bestBitrate = best ? (best.bitrate || best.averageBitrate || 0) : -1;
    if (!best || bitrate > bestBitrate) best = format;
  }
  if (!best) best = formats[0];
  if (!best) return null;

  var chosenMime = String(best.mimeType || "").toLowerCase();
  return {
    url: best.url,
    itag: best.itag,
    bitrate: best.bitrate || best.averageBitrate || 0,
    mimeType: best.mimeType,
    format: (chosenMime.indexOf("mp4") >= 0 || chosenMime.indexOf("m4a") >= 0) ? "m4a" : "webm"
  };
}

/* Extract the best audio rendition from an HLS master playlist. */
function audioPlaylistFromMaster(master) {
  var lines = String(master || "").split("\n");
  var best = "";
  var bestScore = -1;
  var bestIsDefault = false;

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line.indexOf("#EXT-X-MEDIA:") !== 0) continue;
    if (line.indexOf("TYPE=AUDIO") < 0) continue;

    var match = line.match(/URI="([^"]+)"/);
    if (!match) continue;
    var uri = match[1];
    var isDefault = line.indexOf("DEFAULT=YES") >= 0;
    var isDescriptive = /CHARACTERISTICS="[^"]*describes-video/i.test(line);
    if (isDescriptive) continue;

    // Higher bitrate renditions have a larger content length, bandwidth, or itag.
    var score = 0;
    var bw = line.match(/(?:AVERAGE-)?BANDWIDTH=(\d+)/);
    var clen = uri.match(/clen(?:%3D|=)(\d+)/);
    if (clen) {
      score = parseInt(clen[1], 10);
    } else if (bw) {
      score = parseInt(bw[1], 10);
    } else {
      var itag = uri.match(/itag(?:%3D|=)(\d+)/);
      if (itag) score = parseInt(itag[1], 10);
    }
    if (
      score > bestScore ||
      (score === bestScore && isDefault && !bestIsDefault)
    ) {
      bestScore = score;
      bestIsDefault = isDefault;
      best = uri;
    }
  }
  return best;
}

/*
 * HLS path: the audio rendition is split into small MPEG-TS segments that
 * play without PO tokens (unlike progressive URLs, which cap at 1 MiB).
 */
function resolveHls(trackId) {
  var client = CLIENTS.ios_producer;
  var data = playerDetails(trackId, client);
  if (!data || !data.streamingData) return null;

  var master = data.streamingData.hlsManifestUrl || "";
  if (!master) return null;

  var audio = "";
  try {
    var response = http.get(master, { "User-Agent": client.ua });
    if (response && response.ok) audio = audioPlaylistFromMaster(response.body);
  } catch (e) {
    if (settings.debug) log.warn("HLS manifest fetch failed: " + e);
  }

  return {
    audio: audio || master,
    master: master,
    details: data.videoDetails || {}
  };
}

function parsePanelVideo(r) {
  var videoId = r.videoId || "";
  if (!videoId) return null;
  var nav = r.navigationEndpoint || {};
  var vType = nav.watchEndpoint ? videoTypeOf(nav.watchEndpoint) : "";
  if (vType !== "MUSIC_VIDEO_TYPE_ATV") return null;
  var title = textOf(r.title);
  var longByline = r.longBylineText || {};
  var runs = longByline.runs || [];
  var artistParts = [];
  var albumName = "";
  var albumId = "";
  var artistIds = [];
  var section = 0;
  for (var i = 0; i < runs.length; i++) {
    var txt = String(runs[i].text || "");
    if (txt.indexOf(" • ") >= 0) {
      section++;
      continue;
    }
    var be = runs[i].navigationEndpoint && runs[i].navigationEndpoint.browseEndpoint;
    var pt = be ? pageTypeOf(be).toUpperCase() : "";
    if (section === 0) {
      if (txt) artistParts.push(txt);
      if (be && be.browseId && pt.indexOf("ARTIST") >= 0) artistIds.push(be.browseId);
    } else if (section === 1 && !albumName && txt.trim()) {
      albumName = txt.trim();
      if (be && be.browseId && pt.indexOf("ALBUM") >= 0) albumId = be.browseId;
    }
  }
  var artists = artistParts.join("").trim() ||
    textOf(r.shortBylineText) || textOf(longByline) || "";
  artists = String(artists).replace(/ - Topic$/, "");
  var durationMs = parseDurationText(textOf(r.lengthText));
  var images = pickThumbnail(r.thumbnail || r);
  return {
    id: videoId,
    name: title,
    artists: artists,
    artist_ids: artistIds,
    album_name: albumName,
    album_id: albumId,
    duration_ms: durationMs,
    images: images
  };
}

function parseHlsMeta(url) {
  var itag = 0;
  var bitrate = 0;
  var u = String(url || "");
  var itagMatch = u.match(/\/itag\/(\d+)/) || u.match(/itag(?:%3D|=)(\d+)/);
  if (itagMatch) itag = parseInt(itagMatch[1], 10) || 0;
  var clenMatch = u.match(/clen(?:%3D|=)(\d+)/);
  var durMatch = u.match(/dur(?:%3D|=)([0-9.]+)/);
  if (clenMatch && durMatch) {
    var clen = parseFloat(clenMatch[1]);
    var dur = parseFloat(durMatch[1]);
    if (clen > 0 && dur > 0) bitrate = Math.round((clen * 8) / dur);
  }
  return { itag: itag, bitrate: bitrate };
}

/**
 * YouTube Music autoplay/recommendation queue for a track ("Up next" radio).
 * Uses the RDAMVM radio playlist so results are music recommendations, and
 * accepts an optional array of track IDs to exclude for fresh infinite radio.
 */
function getRecommendations(videoId, limit, excludeIds, tasteProfile) {
  if (!videoId) return [];
  limit = typeof limit === "number" && limit > 0 ? limit : 25;
  var profile = tasteProfile ? parseTasteProfile(tasteProfile) : null;
  var pool = [];
  var seen = {};
  seen[videoId] = 1;
  if (Array.isArray(excludeIds)) {
    for (var ex = 0; ex < excludeIds.length; ex++) {
      if (excludeIds[ex]) seen[String(excludeIds[ex])] = 1;
    }
  }
  if (profile) {
    for (var did in profile.dislikedIdsMap) {
      if (Object.prototype.hasOwnProperty.call(profile.dislikedIdsMap, did)) {
        seen[did] = 1;
      }
    }
  }

  function push(track) {
    if (!track || !track.id || seen[track.id]) return;
    if (profile && isSuppressedArtist(track.artists, profile.dislikedArtistsMap)) return;
    seen[track.id] = 1;
    pool.push({
      id: track.id,
      name: track.name || "",
      artists: track.artists || "",
      album_name: track.album_name || "",
      duration_ms: track.duration_ms || 0,
      images: track.images || ""
    });
  }

  function collectFromNext(data) {
    if (!data) return;
    var panels = findAll(data, "playlistPanelVideoRenderer");
    for (var i = 0; i < panels.length; i++) push(parsePanelVideo(panels[i]));
    var rows = findAll(data, "musicResponsiveListItemRenderer");
    for (var r = 0; r < rows.length; r++) {
      var parsed = parseRow(rows[r]);
      if (parsed && parsed.kind === "track" && isOfficialSong(parsed)) {
        push(toTrack(parsed));
      }
    }
  }

  try {
    var body = {
      videoId: videoId,
      playlistId: "RDAMVM" + videoId,
      isAudioOnly: true,
      enablePersistentPlaylistPanel: true,
      tunerSettingValue: "AUTOMIX_SETTING_NORMAL"
    };
    var data = innertube("next", body, CLIENTS.web_remix);
    collectFromNext(data);

    // Pull continuation page for a larger, fresher pool (like YT Music does).
    var cont = searchNextToken(data);
    if (cont && pool.length < limit * 2) {
      try {
        var more = innertube("next", { continuation: cont }, CLIENTS.web_remix);
        collectFromNext(more);
      } catch (e2) {
        if (settings.debug) log.debug("radio continuation skipped: " + e2);
      }
    }

    // Fallback: plain next (no radio playlist) if radio returned few/no fresh items.
    if (pool.length < Math.min(4, limit)) {
      collectFromNext(
        innertube("next", { videoId: videoId, isAudioOnly: true }, CLIENTS.web_remix)
      );
    }
  } catch (e) {
    log.warn("getRecommendations failed: " + e);
  }

  // Taste-rank "Up next" with slight randomness and artist diversity cap.
  if (profile && Object.keys(profile.topArtistRanks).length) {
    var scored = pool.map(function (t) {
      return {
        track: t,
        score: artistAffinityBonus(t.artists, profile.topArtistRanks) + Math.random() * 5
      };
    });
    scored.sort(function (a, b) { return b.score - a.score; });

    var out = [];
    var overflow = [];
    var counts = {};
    for (var s = 0; s < scored.length && out.length < limit; s++) {
      var tr = scored[s].track;
      var names = splitArtistNames(tr.artists);
      var primary = names.length ? names[0] : "";
      if (primary && (counts[primary] || 0) >= 2) {
        overflow.push(tr);
        continue;
      }
      if (primary) counts[primary] = (counts[primary] || 0) + 1;
      out.push(tr);
    }
    for (var ov = 0; ov < overflow.length && out.length < limit; ov++) {
      out.push(overflow[ov]);
    }
    return out;
  }

  // Cold start: shuffle so the same seed produces a different "Up next" each time.
  shuffleInPlace(pool);
  return pool.slice(0, limit);
}

function getDownloadUrl(trackId, quality) {
  if (!trackId) return { success: false, error: "Missing track id", error_type: "not_found" };
  quality = quality || defaultQuality();

  // Fast path: resolve HLS directly first. Official Topic tracks and
  // previously verified ATV tracks skip the extra web_remix round-trip.
  var hls = null;
  var typeDetails = {};
  var cachedType = videoTypeCache[trackId] || "";
  var verifiedOfficial = cachedType === "MUSIC_VIDEO_TYPE_ATV";

  try {
    hls = resolveHls(trackId);
  } catch (e) {
    if (settings.debug) log.warn("HLS resolution failed: " + e);
  }

  var hlsAuthor = hls && hls.details ? String(hls.details.author || "") : "";
  var isTopicTrack = / - Topic$/.test(hlsAuthor);

  if (!verifiedOfficial && !isTopicTrack) {
    var typeData = playerDetails(trackId, CLIENTS.web_remix);
    var musicVideoType = "";
    if (typeData && typeData.videoDetails) {
      typeDetails = typeData.videoDetails;
      musicVideoType = typeDetails.musicVideoType || "";
      if (musicVideoType) {
        videoTypeCache[trackId] = musicVideoType;
        trimCache(videoTypeCache, VIDEO_TYPE_CACHE_MAX);
      }
    }
    if (musicVideoType && musicVideoType !== "MUSIC_VIDEO_TYPE_ATV") {
      return {
        success: false,
        error: "Only official songs can be played (videos are not supported)",
        error_type: "not_found"
      };
    }
  }

  if (hls) {
    var hlsDetails = hls.details;
    var hlsDuration = typeDetails.lengthSeconds || hlsDetails.lengthSeconds;
    var hlsMeta = parseHlsMeta(hls.audio);
    return {
      success: true,
      url: hls.audio,
      hls_url: hls.audio,
      hls_master_url: hls.master,
      format: "hls",
      mime_type: "audio/aac (HLS)",
      quality: quality,
      bitrate: hlsMeta.bitrate,
      itag: hlsMeta.itag,
      title: typeDetails.title || hlsDetails.title || "",
      artist: String(typeDetails.author || hlsDetails.author || "").replace(/ - Topic$/, ""),
      duration_ms: hlsDuration ? parseInt(hlsDuration, 10) * 1000 : 0,
      cover_url: pickThumbnail(typeDetails.thumbnail || typeDetails) ||
        pickThumbnail(hlsDetails.thumbnail || hlsDetails),
      view_count: String(typeDetails.viewCount || hlsDetails.viewCount || ""),
      channel_id: String(typeDetails.channelId || hlsDetails.channelId || ""),
      client: "ios_producer",
      user_agent: CLIENTS.ios_producer.ua
    };
  }

  var lastError = "";
  for (var i = 0; i < PLAYER_CLIENT_ORDER.length; i++) {
    var clientKey = PLAYER_CLIENT_ORDER[i];
    var client = CLIENTS[clientKey];
    var data = playerDetails(trackId, client);
    if (!data) {
      lastError = "No response (" + clientKey + ")";
      continue;
    }

    var status = data.playabilityStatus || {};
    if (status.status && status.status !== "OK") {
      lastError = (status.reason || status.status) + " (" + clientKey + ")";
      continue;
    }

    var formats = audioFormats(data);
    if (!formats.length) {
      lastError = "No audio stream (" + clientKey + ")";
      continue;
    }

    var chosen = chooseAudioFormat(formats, quality);
    if (!chosen) continue;

    var details = data.videoDetails || {};
    return {
      success: true,
      url: chosen.url,
      format: chosen.format,
      mime_type: chosen.mimeType || "",
      quality: quality,
      bitrate: chosen.bitrate,
      itag: chosen.itag,
      title: details.title || "",
      artist: String(details.author || "").replace(/ - Topic$/, ""),
      duration_ms: details.lengthSeconds ? parseInt(details.lengthSeconds, 10) * 1000 : 0,
      cover_url: pickThumbnail(details.thumbnail || details),
      view_count: String(details.viewCount || ""),
      channel_id: String(details.channelId || ""),
      client: clientKey,
      user_agent: client.ua
    };
  }

  return {
    success: false,
    error: lastError || "No playable stream found",
    error_type: "stream_error"
  };
}

/*
 * The runtime has used two download signatures over time:
 *   download(request, progressCallback)
 *   download(trackId, quality, outputPath, progressCallback)
 * Both are accepted here.
 */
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
  var quality = request.quality || defaultQuality();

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

  var outputPath = request.output_path || request.outputPath || "";
  if (!outputPath) {
    var dir = request.output_dir || request.outputDir || "downloads";
    var base = sanitizeFilename(
      (request.track_name || request.title || info.title || trackId) + " - " +
      (request.artist_name || request.artist || info.artist || "YouTube Music")
    );
    outputPath = String(dir).replace(/\/+$/, "") + "/" + base + (info.format === "m4a" ? ".m4a" : ".webm");
  }

  var result;
  try {
    result = file.download(info.url, outputPath, {
      headers: { "User-Agent": info.user_agent || CLIENTS.web_remix.ua },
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
    isrc: request.isrc || ""
  };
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
  getSearchSuggestions: getSearchSuggestions,
  getHomeFeed: getHomeFeed,
  getNewReleases: getNewReleases,
  getLanguageFeed: getLanguageFeed,
  getLyrics: getLyrics,
  getTrack: getTrack,
  getAlbum: getAlbum,
  getArtist: getArtist,
  getPlaylist: getPlaylist,

  handleURL: handleURL,
  enrichTrack: enrichTrack,

  checkAvailability: checkAvailability,
  getRecommendations: getRecommendations,
  getDownloadUrl: getDownloadUrl,
  download: download
});
