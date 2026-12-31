/* ============================================================================
 * ns3 Apple Music
 * Online streaming provider for the ns3 music app.
 *
 * Full-track playback uses Apple's official HLS assets with Widevine DRM.
 * Nothing is downloaded, decrypted, exported, or cached to disk. The
 * media-user-token and developer token stay in extension memory / app secret
 * settings and are only forwarded to the native Media3 player for each track.
 *
 * One file, no imports/requires: the extension runtime loads this script as-is
 * inside a QuickJS sandbox.
 * ==========================================================================*/

var EXT_ID = "ns3-apple-music";
var EXT_SOURCE = "ns3-apple-music";
var APPLE_HOME = "https://music.apple.com";
var APPLE_BETA_HOME = "https://beta.music.apple.com/";
var AMP_API = "https://amp-api.music.apple.com";
var API_MEDIA = "https://api.music.apple.com";
var LICENSE_ENDPOINT =
  "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense";
var APPLE_WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
var APPLE_UNAUTHORIZED = /HTTP 40[13]\b/;
var APPLE_TRACK_PAGE = 300;
var CHART_CACHE_MS = 5 * 60 * 1000;
var DEV_JWT_MARGIN_MS = 24 * 60 * 60 * 1000;
var APPLE_RATE_LIMIT_MIN_MS = 5 * 1000;
var APPLE_RATE_LIMIT_BASE_MS = 30 * 1000;
var APPLE_RATE_LIMIT_MAX_MS = 30 * 60 * 1000;

var WIDEVINE_UUID = "edef8ba9-79d6-4ace-a3c8-27dcd51d21ed";
var WIDEVINE_KEYFORMAT =
  "urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed";
var WIDEVINE_DEFAULT_KEY_URI =
  "data:text/plain;base64,AAAAOHBzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAABgSEAAAAAAAAAAAczEvZTEgICBI88aJmwY=";

var AUDIO_GROUPS = [
  "audio-stereo-256",
  "audio-stereo-128",
  "audio-HE-stereo-64",
  "audio-stereo-256-binaural",
  "audio-stereo-128-binaural",
  "audio-HE-stereo-64-binaural"
];

var APPLE_STOREFRONTS = [
  ["cn", "中国内地"],
  ["hk", "中国香港"],
  ["tw", "中国台湾"],
  ["us", "美国"],
  ["jp", "日本"],
  ["kr", "韩国"],
  ["gb", "英国"],
  ["sg", "新加坡"],
  ["in", "印度"],
  ["au", "澳大利亚"],
  ["ca", "加拿大"],
  ["de", "德国"],
  ["fr", "法国"],
  ["es", "西班牙"],
  ["it", "意大利"],
  ["nl", "荷兰"],
  ["br", "巴西"],
  ["mx", "墨西哥"],
  ["id", "印度尼西亚"],
  ["th", "泰国"],
  ["my", "马来西亚"],
  ["ph", "菲律宾"],
  ["vn", "越南"],
  ["tr", "土耳其"],
  ["ae", "阿联酋"],
  ["sa", "沙特阿拉伯"],
  ["za", "南非"],
  ["nz", "新西兰"],
  ["se", "瑞典"],
  ["no", "挪威"],
  ["dk", "丹麦"],
  ["fi", "芬兰"],
  ["pl", "波兰"],
  ["ru", "俄罗斯"],
  ["ua", "乌克兰"],
  ["ar", "阿根廷"],
  ["cl", "智利"],
  ["co", "哥伦比亚"],
  ["eg", "埃及"],
  ["ng", "尼日利亚"],
  ["il", "以色列"],
  ["gr", "希腊"],
  ["pt", "葡萄牙"],
  ["ie", "爱尔兰"],
  ["at", "奥地利"],
  ["ch", "瑞士"],
  ["be", "比利时"],
  ["cz", "捷克"],
  ["ro", "罗马尼亚"],
  ["hu", "匈牙利"]
];

var APPLE_CATEGORIES = [
  ["1526756058", "热门"],
  ["1479949880", "C-Pop"],
  ["1019400042", "国语流行"],
  ["1019398918", "粤语流行"],
  ["1019399540", "国际流行"],
  ["1019399551", "K-Pop"],
  ["1019399547", "J-Pop"],
  ["989061415", "嘻哈/说唱"],
  ["1019400044", "R&B"],
  ["1019400046", "摇滚"],
  ["1019397973", "另类音乐"],
  ["976439535", "舞曲"],
  ["976439536", "电子"],
  ["976439541", "独立音乐"],
  ["1019399549", "爵士乐"],
  ["1019398924", "古典音乐"],
  ["976439528", "蓝调"],
  ["976439534", "乡村音乐"],
  ["1531542847", "拉丁音乐"],
  ["988656348", "非洲音乐"],
  ["976439543", "金属乐"],
  ["976439550", "朋克乐"],
  ["1019400049", "不插电"],
  ["1231181168", "影视原声"],
  ["1441811365", "DJ 混音精选"],
  ["1532467784", "瞩目之星"],
  ["1554938339", "年代之声"],
  ["1564180390", "空间音频"],
  ["989010186", "亲子"]
];

var APPLE_LYRIC_ENDPOINTS = ["syllable-lyrics", "lyrics"];

var APPLE_LYRIC_SOURCES = [
  {
    name: "zarz",
    url: "https://api.zarz.moe/apple-music/lyrics",
    query: function (id) {
      return "id=" + encodeParam(id) + "&v=1";
    },
    extract: function (body) {
      try {
        var parsed = JSON.parse(body);
        return parsed && parsed.ttmlContent ? String(parsed.ttmlContent) : "";
      } catch (e) {
        return "";
      }
    }
  },
  {
    name: "paxsenix",
    url: "https://lyrics.paxsenix.org/apple-music/lyrics",
    query: function (id) {
      return "id=" + encodeParam(id) + "&ttml=true";
    },
    extract: function (body) {
      var trimmed = String(body || "").replace(/^\s+/, "");
      return trimmed.indexOf("<tt") === 0 || trimmed.indexOf("<?xml") === 0
        ? trimmed
        : "";
    }
  },
  {
    name: "amll",
    url: "https://api.amll.dev/v1/lyrics/get",
    query: function (id) {
      return "appleMusicId=" + encodeParam(id);
    },
    extract: function (body) {
      try {
        var parsed = JSON.parse(body);
        var data = parsed && parsed.data;
        return data && data.lyrics ? String(data.lyrics) : "";
      } catch (e) {
        return "";
      }
    }
  }
];

/* -------------------------------------------------------------------------- */
/* state (memory only)                                                        */
/* -------------------------------------------------------------------------- */

var settings = {};

var developerTokenCache = { token: "", freshUntil: 0 };
var rejectedDeveloperToken = "";
var appleRateLimitUntil = 0;
var appleRateLimitLastAt = 0;
var appleRateLimitStrikes = 0;
var accountAttempted = false;
var accountResult = null;
var accountStorefront = "";
var accountActive = null;

var chartCache = {};
var lyricsCache = {};
var trackInfoById = {};
var searchCache = {};
var playlistCache = {};
var albumCache = {};
var artistCache = {};

var TRACK_INFO_MAX = 500;
var SEARCH_CACHE_MAX = 40;
var LYRICS_CACHE_MAX = 120;

/* -------------------------------------------------------------------------- */
/* generic helpers                                                            */
/* -------------------------------------------------------------------------- */

function trimCache(map, maxEntries) {
  var keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  var excess = keys.length - maxEntries;
  for (var i = 0; i < excess; i++) delete map[keys[i]];
}

function str(value) {
  if (value === undefined || value === null) return "";
  return String(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function pickText() {
  for (var i = 0; i < arguments.length; i++) {
    var value = arguments[i];
    if (value === undefined || value === null) continue;
    if (typeof value === "object") {
      if (Array.isArray(value)) {
        var joined = [];
        for (var j = 0; j < value.length; j++) {
          var entry = value[j];
          if (entry === undefined || entry === null) continue;
          if (typeof entry === "object" && entry.name) {
            joined.push(str(entry.name));
          } else {
            joined.push(str(entry));
          }
        }
        var listText = joined.join(", ").trim();
        if (listText) return listText;
        continue;
      }
      if (value.name) {
        var name = str(value.name).trim();
        if (name) return name;
      }
      if (value.url) {
        var url = str(value.url).trim();
        if (url) return url;
      }
      continue;
    }
    var text = String(value).trim();
    if (text) return text;
  }
  return "";
}

function firstText() {
  for (var i = 0; i < arguments.length; i++) {
    var value = arguments[i];
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      var trimmed = value.trim();
      if (trimmed) return trimmed;
    } else if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
  }
  return "";
}

function toNumber(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  var n = Number(value);
  return isFinite(n) ? n : fallback;
}

function intValue(value, fallback) {
  var n = toNumber(value, fallback);
  return Math.floor(n);
}

function parseJsonSafe(body) {
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

function errorText(error) {
  if (error && error.message !== undefined && error.message !== null) {
    return String(error.message);
  }
  return String(error);
}

function urlHostForLog(value) {
  var match = /^https?:\/\/([^\/?#]+)/i.exec(str(value).trim());
  return match && match[1] ? match[1].toLowerCase() : "";
}

function tokenShape(token) {
  var value = str(token).trim();
  if (!value) return "missing";
  var valid = /^[A-Za-z0-9+/=_.-]+$/.test(value);
  var padding = value.length - value.replace(/=+$/, "").length;
  return "len=" + value.length + " valid=" + valid + " padding=" + padding;
}

function debugLog(message) {
  if (settings.appleDebug === true) {
    log.info("ns3 Apple Music: " + String(message || ""));
  }
}

function warnLog(message) {
  if (settings.appleDebug === true) {
    log.warn("ns3 Apple Music: " + String(message || ""));
  }
}

function infoLog(message) {
  log.info("ns3 Apple Music: " + String(message || ""));
}

/* -------------------------------------------------------------------------- */
/* URL encoding / resolution                                                  */
/* -------------------------------------------------------------------------- */

function encodeParam(value) {
  return encodeURIComponent(str(value))
    .replace(/[!'()*]/g, function (ch) {
      return "%" + ch.charCodeAt(0).toString(16).toUpperCase();
    });
}

function encodeParams(params) {
  var parts = [];
  if (!params) return "";
  for (var key in params) {
    if (!hasOwn(params, key)) continue;
    parts.push(encodeParam(key) + "=" + encodeParam(params[key]));
  }
  return parts.join("&");
}

function normalizePath(path) {
  var input = str(path || "/");
  var segments = input.split("/");
  var out = [];
  for (var i = 0; i < segments.length; i++) {
    var segment = segments[i];
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length > 0) out.pop();
      continue;
    }
    out.push(segment);
  }
  var prefix = input.charAt(0) === "/" ? "/" : "";
  var result = prefix + out.join("/");
  if (input.charAt(input.length - 1) === "/" && result.charAt(result.length - 1) !== "/") {
    result += "/";
  }
  return result || "/";
}

function resolveUrl(base, relative) {
  var rel = str(relative || "").trim();
  if (!rel) return str(base || "");
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) return rel;
  var match = str(base || "").match(
    /^([a-zA-Z][a-zA-Z0-9+.-]*:)?\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/
  );
  if (!match) return rel;
  var scheme = match[1] || "";
  var authority = match[2] || "";
  var basePath = match[3] || "/";
  if (rel.indexOf("//") === 0) return scheme + rel;
  var hash = "";
  var hashIndex = rel.indexOf("#");
  if (hashIndex >= 0) {
    hash = rel.slice(hashIndex);
    rel = rel.slice(0, hashIndex);
  }
  if (rel.charAt(0) === "?") {
    return scheme + "//" + authority + basePath + rel + hash;
  }
  var query = "";
  var queryIndex = rel.indexOf("?");
  if (queryIndex >= 0) {
    query = rel.slice(queryIndex);
    rel = rel.slice(0, queryIndex);
  }
  var resolvedPath;
  if (rel.charAt(0) === "/") {
    resolvedPath = normalizePath(rel);
  } else {
    var dir = basePath.replace(/[^\/]*$/, "");
    resolvedPath = normalizePath(dir + rel);
  }
  return scheme + "//" + authority + resolvedPath + query + hash;
}

/* -------------------------------------------------------------------------- */
/* cookie / token / developer token                                           */
/* -------------------------------------------------------------------------- */

function parseCookieParts(cookie) {
  var parts = {};
  var text = str(cookie);
  var chunks = text.split(";");
  for (var i = 0; i < chunks.length; i++) {
    var part = chunks[i];
    var index = part.indexOf("=");
    if (index > 0) {
      var key = part.slice(0, index).trim();
      var value = part.slice(index + 1).trim();
      parts[key] = value;
    }
  }
  return parts;
}

function isValidTokenValue(value) {
  var text = str(value).trim();
  return text.length >= 16 &&
    text.length <= 20000 &&
    /^[A-Za-z0-9+/=_.-]+$/.test(text);
}

function normalizeTokenValue(value) {
  var text = str(value).trim();
  if (!text) return "";
  if (isValidTokenValue(text)) return text;
  var unquoted = text.replace(/^["']+|["']+$/g, "").trim();
  if (isValidTokenValue(unquoted)) return unquoted;
  if (text.indexOf("%") >= 0) {
    try {
      var decoded = decodeURIComponent(text).trim();
      if (isValidTokenValue(decoded)) return decoded;
    } catch (e) {}
  }
  // Older auth captures sometimes lost base64 "+" to form decoding, which
  // turns it into spaces. Recover it when the rest is valid.
  var spaced = text.replace(/ /g, "+");
  if (isValidTokenValue(spaced)) return spaced;
  var compact = text.replace(/\s+/g, "");
  if (isValidTokenValue(compact)) return compact;
  return "";
}

function mediaUserToken() {
  var raw = str(settings.appleMediaUserToken).trim();
  if (!raw) return "";
  var parts = parseCookieParts(raw);
  if (hasOwn(parts, "media-user-token")) {
    return normalizeTokenValue(parts["media-user-token"]);
  }
  // A cookie string without a media-user-token entry is not a raw token.
  if (raw.indexOf(";") >= 0) return "";
  // Raw Music User Tokens have the Apple web "0." prefix, often include
  // base64 padding "=", and should keep their dots. Do not reject them for
  // containing "." or trailing "=".
  return normalizeTokenValue(raw);
}

function userDeveloperToken() {
  var explicit = str(settings.appleDeveloperToken).trim();
  if (explicit) {
    if (/^bearer\s+/i.test(explicit)) explicit = explicit.replace(/^bearer\s+/i, "").trim();
    return explicit;
  }
  var parts = parseCookieParts(str(settings.appleMediaUserToken));
  var cookieToken = str(parts["token"]).trim();
  if (cookieToken) {
    if (/^bearer\s+/i.test(cookieToken)) cookieToken = cookieToken.replace(/^bearer\s+/i, "").trim();
    return cookieToken;
  }
  return "";
}

function decodeBase64UrlText(value) {
  var input = str(value).replace(/-/g, "+").replace(/_/g, "/");
  while (input.length % 4 !== 0) input += "=";
  try {
    var binary = atob(input);
    var encoded = "";
    for (var i = 0; i < binary.length; i++) {
      var hex = binary.charCodeAt(i).toString(16);
      if (hex.length < 2) hex = "0" + hex;
      encoded += "%" + hex;
    }
    return decodeURIComponent(encoded);
  } catch (e) {
    return "";
  }
}

function jwtPart(token, index) {
  var pieces = str(token).split(".");
  if (pieces.length <= index) return null;
  var decoded = decodeBase64UrlText(pieces[index]);
  if (!decoded) return null;
  var parsed = parseJsonSafe(decoded);
  return parsed && typeof parsed === "object" ? parsed : null;
}

function jwtHeader(token) {
  return jwtPart(token, 0) || {};
}

function jwtPayload(token) {
  return jwtPart(token, 1) || {};
}

function jwtExpirySeconds(token) {
  var parsed = jwtPart(token, 1);
  if (!parsed) return null;
  var exp = parsed.exp;
  if (typeof exp === "number" && isFinite(exp)) return exp;
  if (typeof exp === "string" && /^\d+$/.test(exp)) return Number(exp);
  return null;
}

function isWebPlayDeveloperToken(token) {
  var header = jwtHeader(token);
  var payload = jwtPayload(token);
  return header.kid === "WebPlayKid" && payload.iss === "AMPWebPlay";
}

function jwtSummary(token) {
  var header = jwtHeader(token);
  var payload = jwtPayload(token);
  var exp = jwtExpirySeconds(token);
  var parts = [];
  if (header.kid) parts.push("kid=" + str(header.kid));
  if (payload.iss) parts.push("iss=" + str(payload.iss));
  if (exp !== null) {
    var remaining = Math.round((exp * 1000 - Date.now()) / 3600000);
    parts.push("expiresInHours=" + remaining);
  }
  return parts.join(" ");
}

function jwtExpired(token, nowMs) {
  var exp = jwtExpirySeconds(token);
  if (exp === null) return true;
  var now = nowMs === undefined ? Date.now() : nowMs;
  return exp * 1000 - DEV_JWT_MARGIN_MS <= now;
}

function appleBundlePaths(html) {
  var text = str(html);
  var result = [];
  var regexes = [
    /\/assets\/index[^\/"]*\.js/g,
    /\/assets\/[A-Za-z0-9._~-]+\.js/g
  ];
  for (var r = 0; r < regexes.length; r++) {
    var regex = regexes[r];
    var match;
    while ((match = regex.exec(text)) !== null) {
      var path = match[0];
      if (path && result.indexOf(path) < 0) result.push(path);
      if (match.index === regex.lastIndex) regex.lastIndex++;
    }
  }
  if (result.length > 2) result = result.slice(0, 2);
  return result;
}

function appleTokens(js) {
  var text = str(js);
  var regex =
    /eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g;
  var result = [];
  var match;
  while ((match = regex.exec(text)) !== null) {
    var token = match[0];
    if (result.indexOf(token) < 0) result.push(token);
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* HTTP                                                                       */
/* -------------------------------------------------------------------------- */

function appleFailureSummary(body) {
  var text = str(body).trim();
  if (!text) return "";
  var parsed = parseJsonSafe(text);
  if (!parsed || typeof parsed !== "object") return "";
  var parts = [];
  function add(label, value) {
    var clean = str(value).replace(/\s+/g, " ").trim();
    if (!clean) return;
    if (clean.length > 140) clean = clean.slice(0, 140);
    parts.push(label + "=" + clean);
  }
  if (parsed.failureType !== undefined && parsed.failureType !== null) {
    add("failureType", parsed.failureType);
  }
  if (parsed.status !== undefined && parsed.status !== null) {
    add("status", parsed.status);
  }
  if (parsed.customerMessage) add("message", parsed.customerMessage);
  if (parsed.message) add("message", parsed.message);
  if (parsed.errorCode !== undefined && parsed.errorCode !== null) {
    add("errorCode", parsed.errorCode);
  }
  if (Array.isArray(parsed.errors) && parsed.errors.length) {
    var first = parsed.errors[0] || {};
    var errorTextValue = [first.title, first.detail, first.status]
      .filter(function (entry) {
        return entry !== undefined && entry !== null && str(entry).trim() !== "";
      })
      .join(" / ");
    add("error", errorTextValue);
  }
  return parts.join(" ");
}

function isAppleHostUrl(url) {
  var host = urlHostForLog(url);
  if (!host) return false;
  var domains = ["apple.com", "itunes.com", "mzstatic.com"];
  for (var i = 0; i < domains.length; i++) {
    var domain = domains[i];
    if (host === domain) return true;
    var suffix = "." + domain;
    if (host.length > suffix.length &&
        host.slice(host.length - suffix.length) === suffix) {
      return true;
    }
  }
  return false;
}

function headerValueFromResponse(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  var wanted = str(name).toLowerCase();
  for (var key in headers) {
    if (!hasOwn(headers, key)) continue;
    if (str(key).toLowerCase() !== wanted) continue;
    var value = headers[key];
    if (Array.isArray(value)) value = value.length ? value[0] : "";
    return str(value).trim();
  }
  return "";
}

function parseRetryAfterMs(value) {
  var raw = str(value).trim();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) {
    return Math.max(0, parseInt(raw, 10) * 1000);
  }
  var parsed = Date.parse(raw);
  if (!isNaN(parsed)) return Math.max(0, parsed - Date.now());
  return 0;
}

function parseRetryAfterHeader(headers) {
  return parseRetryAfterMs(headerValueFromResponse(headers, "retry-after"));
}

function appleRateLimitRemainingMs() {
  var now = Date.now();
  if (appleRateLimitUntil <= now) {
    appleRateLimitUntil = 0;
    return 0;
  }
  return appleRateLimitUntil - now;
}

function appleRateLimitError(retryAfterMs) {
  var remaining = retryAfterMs > 0 ? retryAfterMs : appleRateLimitRemainingMs();
  if (remaining <= 0) remaining = APPLE_RATE_LIMIT_BASE_MS;
  var seconds = Math.max(1, Math.ceil(remaining / 1000));
  var error = new Error(
    "Apple Music is temporarily rate-limited. Please try again in " + seconds + "s."
  );
  error.appleRateLimited = true;
  error.retryAfterMs = remaining;
  error.status = 429;
  return error;
}

function isAppleRateLimitError(error) {
  if (!error) return false;
  if (error.appleRateLimited === true) return true;
  var text = errorText(error).toLowerCase();
  return text.indexOf("rate-limited") >= 0 ||
    text.indexOf("rate limited") >= 0 ||
    text.indexOf("too many requests") >= 0 ||
    text.indexOf("http 429") >= 0 ||
    text.indexOf("status=429") >= 0;
}

function assertAppleRateLimitClear() {
  var remaining = appleRateLimitRemainingMs();
  if (remaining > 0) throw appleRateLimitError(remaining);
}

function isAppleRateLimitResponse(status, body, retryAfterMs) {
  if (status === 429) return true;
  if (status !== 403 && status !== 503) return false;
  if (retryAfterMs > 0) return true;
  return /rate[ -]?limit|too many requests|throttl/i.test(str(body));
}

function enterAppleRateLimit(url, status, retryAfterMs) {
  var now = Date.now();
  if (now - appleRateLimitLastAt > APPLE_RATE_LIMIT_MAX_MS) {
    appleRateLimitStrikes = 0;
  }
  appleRateLimitStrikes = Math.min(appleRateLimitStrikes + 1, 8);
  var exponential =
    APPLE_RATE_LIMIT_BASE_MS *
    Math.pow(2, Math.min(appleRateLimitStrikes - 1, 5));
  var cooldown = Math.max(retryAfterMs > 0 ? retryAfterMs : 0, exponential);
  cooldown = Math.max(
    APPLE_RATE_LIMIT_MIN_MS,
    Math.min(APPLE_RATE_LIMIT_MAX_MS, cooldown)
  );
  // Small positive jitter spreads retries across shared-account clients.
  cooldown = Math.round(cooldown * (1 + Math.random() * 0.2));
  cooldown = Math.min(APPLE_RATE_LIMIT_MAX_MS, cooldown);
  appleRateLimitUntil = Math.max(appleRateLimitUntil, now + cooldown);
  appleRateLimitLastAt = now;
  var remaining = appleRateLimitUntil - now;
  infoLog(
    "rate limited host=" + urlHostForLog(url) +
    " status=" + status +
    " retryAfterMs=" + (retryAfterMs > 0 ? retryAfterMs : 0) +
    " cooldownMs=" + remaining +
    " strikes=" + appleRateLimitStrikes
  );
  return remaining;
}

function noteAppleSuccess(requestStartedAt) {
  var startedAt = typeof requestStartedAt === "number"
    ? requestStartedAt
    : Date.now();
  if (startedAt <= appleRateLimitLastAt) {
    debugLog("ignoring stale Apple success from before rate-limit cooldown");
    return;
  }
  if (appleRateLimitStrikes > 0 || appleRateLimitUntil > 0) {
    debugLog("Apple rate-limit cooldown cleared after successful response");
  }
  appleRateLimitStrikes = 0;
  appleRateLimitUntil = 0;
}

function syncRateLimitCooldown(retryAfterMs) {
  var ms = Number(retryAfterMs);
  if (!isFinite(ms)) ms = 0;
  var now = Date.now();
  if (ms <= 0) {
    appleRateLimitUntil = 0;
    appleRateLimitStrikes = 0;
    return 0;
  }
  var cooldown = Math.max(
    APPLE_RATE_LIMIT_MIN_MS,
    Math.min(APPLE_RATE_LIMIT_MAX_MS, Math.round(ms))
  );
  var target = now + cooldown;
  if (target > appleRateLimitUntil) appleRateLimitUntil = target;
  appleRateLimitLastAt = now;
  var remaining = appleRateLimitRemainingMs();
  infoLog("rate-limit cooldown synced from player remainingMs=" + remaining);
  return remaining;
}

function rateLimitedStreamResult(retryAfterMs) {
  var remaining = retryAfterMs > 0 ? retryAfterMs : appleRateLimitRemainingMs();
  if (remaining <= 0) remaining = APPLE_RATE_LIMIT_BASE_MS;
  var seconds = Math.max(1, Math.ceil(remaining / 1000));
  return {
    success: false,
    error:
      "Apple Music is temporarily rate-limited. Please try again in " +
      seconds + "s.",
    error_type: "rate_limited",
    retry_after_ms: remaining,
    retry_after_s: seconds
  };
}

function sessionRateLimitedResult(status, retryAfterMs, token) {
  var remaining = retryAfterMs > 0 ? retryAfterMs : appleRateLimitRemainingMs();
  if (remaining <= 0) remaining = APPLE_RATE_LIMIT_BASE_MS;
  return {
    valid: false,
    rejected: false,
    rateLimited: true,
    status: status || 429,
    retry_after_ms: remaining,
    error: "Apple Music is temporarily rate-limited. Please try again later.",
    tokenShape: tokenShape(token)
  };
}

function curlResponse(url, headers) {
  var appleUrl = isAppleHostUrl(url);
  if (appleUrl) assertAppleRateLimitClear();
  var requestStartedAt = Date.now();
  var response;
  try {
    response = http.get(String(url), headers || {});
  } catch (error) {
    throw new Error("Apple request failed: " + errorText(error));
  }
  var status = response && response.statusCode !== undefined
    ? response.statusCode
    : 0;
  var body = response && response.body !== undefined && response.body !== null
    ? String(response.body)
    : "";
  var responseHeaders =
    response && response.headers && typeof response.headers === "object"
      ? response.headers
      : {};
  var result = {
    status: status,
    ok: !!(response && response.ok),
    body: body,
    headers: responseHeaders,
    rateLimited: false,
    retryAfterMs: 0
  };
  if (appleUrl) {
    var retryAfterHeaderMs = parseRetryAfterHeader(responseHeaders);
    if (isAppleRateLimitResponse(status, body, retryAfterHeaderMs)) {
      result.rateLimited = true;
      result.ok = false;
      result.retryAfterMs = enterAppleRateLimit(
        url,
        status,
        retryAfterHeaderMs
      );
    } else if (result.ok) {
      noteAppleSuccess(requestStartedAt);
    }
  }
  return result;
}

function curlGet(url, headers) {
  var response = curlResponse(url, headers);
  if (!response.ok) {
    if (response.rateLimited) {
      throw appleRateLimitError(response.retryAfterMs);
    }
    var detail = appleFailureSummary(response.body);
    throw new Error(
      "HTTP " + response.status +
      (detail ? " (" + detail + ")" : "") +
      " for Apple Music request"
    );
  }
  return response.body;
}

function tokenStatus(token) {
  try {
    curlGet(
      AMP_API + "/v1/catalog/us/search?term=apple&types=songs&limit=1",
      {
        "Authorization": "Bearer " + token,
        "Origin": APPLE_HOME
      }
    );
    return "";
  } catch (e) {
    if (isAppleRateLimitError(e)) throw e;
    return errorText(e);
  }
}

function tokenWorks(token) {
  return tokenStatus(token) === "";
}

function developerTokenRank(token) {
  var header = jwtHeader(token);
  var payload = jwtPayload(token);
  var kid = str(header.kid);
  var iss = str(payload.iss);
  if (kid === "WebPlayKid" && iss === "AMPWebPlay") return 3;
  if (kid === "WebPlayKid" || iss === "AMPWebPlay") return 2;
  return 1;
}

function ensureAutoDeveloperToken(forceRefresh) {
  var now = Date.now();
  if (
    !forceRefresh &&
    developerTokenCache.token &&
    developerTokenCache.freshUntil > now
  ) {
    return developerTokenCache.token;
  }

  var home = curlGet(APPLE_BETA_HOME, {
    "User-Agent": APPLE_WEB_UA,
    "Accept": "text/html"
  });
  var bundles = appleBundlePaths(home);
  if (!bundles.length) {
    throw new Error("apple: index.js URI not found");
  }

  var lastError = "apple: token not found in bundles";
  for (var b = 0; b < bundles.length; b++) {
    var bundle = bundles[b];
    var js;
    try {
      js = curlGet(APPLE_HOME + bundle, {
        "User-Agent": APPLE_WEB_UA,
        "Accept": "application/javascript, text/javascript, */*"
      });
    } catch (error) {
      if (isAppleRateLimitError(error)) throw error;
      lastError = "apple: bundle fetch failed (" + errorText(error) + ")";
      continue;
    }
    var tokens = appleTokens(js);
    if (!tokens.length) continue;
    var ordered = tokens.slice(0);
    ordered.sort(function (a, b) {
      return developerTokenRank(b) - developerTokenRank(a);
    });
    var chosen = "";
    var rejected = "";
    for (var t = 0; t < ordered.length; t++) {
      var status = tokenStatus(ordered[t]);
      if (!status) {
        chosen = ordered[t];
        break;
      }
      if (!rejected) rejected = status;
    }
    if (chosen) {
      var exp = jwtExpirySeconds(chosen);
      if (exp !== null && !jwtExpired(chosen, Date.now())) {
        developerTokenCache.token = chosen;
        developerTokenCache.freshUntil = exp * 1000 - DEV_JWT_MARGIN_MS;
      }
      infoLog(
        "developer token selected " + jwtSummary(chosen) +
        " candidates=" + tokens.length +
        " rank=" + developerTokenRank(chosen)
      );
      return chosen;
    }
    lastError =
      "apple: no usable token in " + bundle + " (" + tokens.length +
      " candidates" + (rejected ? ", " + rejected : "") + ")";
  }
  throw new Error(lastError);
}

function resolveDeveloperToken(forceRefresh) {
  var userToken = userDeveloperToken();
  if (userToken && userToken !== rejectedDeveloperToken) {
    debugLog("using configured developer token " + jwtSummary(userToken));
    return { token: userToken, userSupplied: true };
  }
  return {
    token: ensureAutoDeveloperToken(!!forceRefresh),
    userSupplied: false
  };
}

function appleApiGet(full, headers) {
  var auth = resolveDeveloperToken(false);

  function perform(token) {
    var requestHeaders = {};
    for (var key in headers) {
      if (hasOwn(headers, key)) requestHeaders[key] = headers[key];
    }
    requestHeaders["Authorization"] = "Bearer " + token;
    return curlGet(full, requestHeaders);
  }

  try {
    return perform(auth.token);
  } catch (error) {
    if (isAppleRateLimitError(error)) throw error;
    if (!APPLE_UNAUTHORIZED.test(errorText(error))) throw error;
    if (auth.userSupplied) {
      // A bundled owner developer token can expire. Stop using the stale
      // configured value for this process and fall back to a fresh WebPlay
      // token instead of failing every request.
      rejectedDeveloperToken = auth.token;
      debugLog("configured developer token rejected; using auto token");
    }
    var refreshed;
    try {
      refreshed = resolveDeveloperToken(true);
    } catch (refreshError) {
      if (isAppleRateLimitError(refreshError)) throw refreshError;
      throw error;
    }
    return perform(refreshed.token);
  }
}

function ampGetRaw(uri, mediaTokenHeader) {
  var full = /^https?:\/\//i.test(uri) ? uri : AMP_API + uri;
  var mediaToken = mediaUserToken();
  var headers = {
    "Origin": APPLE_HOME,
    "Referer": APPLE_HOME + "/",
    "Accept": "application/json"
  };
  if (mediaToken) {
    headers["Cookie"] = "media-user-token=" + mediaToken;
    if (mediaTokenHeader) {
      headers["media-user-token"] = mediaToken;
      headers["X-Apple-Music-User-Token"] = mediaToken;
    }
  }
  return appleApiGet(full, headers);
}

function ampGet(uri, params, mediaTokenHeader) {
  var full = uri.charAt(0) === "/" ? AMP_API + uri : uri;
  var query = encodeParams(params || {});
  if (query) {
    full += (full.indexOf("?") >= 0 ? "&" : "?") + query;
  }
  return ampGetRaw(full, mediaTokenHeader === true);
}

function mediaApiGet(uri, params, tokenMode) {
  var full = /^https?:\/\//i.test(uri) ? uri : API_MEDIA + uri;
  var query = encodeParams(params || {});
  if (query) {
    full += (full.indexOf("?") >= 0 ? "&" : "?") + query;
  }
  var mediaToken = mediaUserToken();
  var headers = {
    "Origin": APPLE_HOME,
    "Referer": APPLE_HOME + "/",
    "Accept": "application/json"
  };
  if (mediaToken) {
    if (tokenMode === "x-apple") {
      headers["X-Apple-Music-User-Token"] = mediaToken;
    } else if (tokenMode === "music-user-token") {
      headers["Music-User-Token"] = mediaToken;
    } else {
      headers["Music-User-Token"] = mediaToken;
      headers["X-Apple-Music-User-Token"] = mediaToken;
    }
  }
  return appleApiGet(full, headers);
}

function validateSession() {
  var token = mediaUserToken();
  if (!token) {
    return {
      valid: false,
      rejected: false,
      status: 0,
      error: "Not connected",
      tokenShape: tokenShape(token)
    };
  }
  var resolved;
  try {
    resolved = resolveDeveloperToken(false);
  } catch (error) {
    if (isAppleRateLimitError(error)) {
      infoLog(
        "session validation rate limited token=" + tokenShape(token) +
        " retryAfterMs=" + appleRateLimitRemainingMs()
      );
      return sessionRateLimitedResult(
        429,
        appleRateLimitRemainingMs(),
        token
      );
    }
    infoLog(
      "session validation skipped token=" + tokenShape(token) +
      " error=" + errorText(error)
    );
    return {
      valid: false,
      rejected: false,
      status: 0,
      error: "Developer token unavailable: " + errorText(error),
      tokenShape: tokenShape(token)
    };
  }
  function fetchStorefront(devToken) {
    return curlResponse(API_MEDIA + "/v1/me/storefront", {
      "Origin": APPLE_HOME,
      "Referer": APPLE_HOME + "/",
      "Accept": "application/json",
      "Authorization": "Bearer " + devToken,
      "Music-User-Token": token
    });
  }
  var response;
  try {
    response = fetchStorefront(resolved.token);
    if (response.rateLimited) {
      infoLog(
        "session validation rate limited token=" + tokenShape(token) +
        " retryAfterMs=" + response.retryAfterMs
      );
      return sessionRateLimitedResult(
        response.status,
        response.retryAfterMs,
        token
      );
    }
    if (
      !response.ok &&
      !response.rateLimited &&
      APPLE_UNAUTHORIZED.test("HTTP " + response.status)
    ) {
      if (resolved.userSupplied) {
        // A bundled developer token can expire while the Music User Token is
        // still valid. Retry once with a freshly scraped WebPlay token before
        // reporting the owner session as rejected.
        rejectedDeveloperToken = resolved.token;
        debugLog("configured developer token rejected; using auto token");
      }
      var refreshed = null;
      try {
        refreshed = resolveDeveloperToken(true);
      } catch (refreshError) {
        if (isAppleRateLimitError(refreshError)) {
          infoLog(
            "session validation rate limited token=" + tokenShape(token) +
            " retryAfterMs=" + appleRateLimitRemainingMs()
          );
          return sessionRateLimitedResult(
            429,
            appleRateLimitRemainingMs(),
            token
          );
        }
        debugLog(
          "session validation token refresh failed: " +
          errorText(refreshError)
        );
      }
      if (refreshed) {
        resolved = refreshed;
        response = fetchStorefront(resolved.token);
        if (response.rateLimited) {
          infoLog(
            "session validation rate limited token=" + tokenShape(token) +
            " retryAfterMs=" + response.retryAfterMs
          );
          return sessionRateLimitedResult(
            response.status,
            response.retryAfterMs,
            token
          );
        }
      }
    }
  } catch (error) {
    if (isAppleRateLimitError(error)) {
      infoLog(
        "session validation rate limited token=" + tokenShape(token) +
        " retryAfterMs=" + appleRateLimitRemainingMs()
      );
      return sessionRateLimitedResult(
        429,
        appleRateLimitRemainingMs(),
        token
      );
    }
    infoLog(
      "session validation request failed token=" + tokenShape(token) +
      " error=" + errorText(error)
    );
    return {
      valid: false,
      rejected: false,
      status: 0,
      error: errorText(error),
      tokenShape: tokenShape(token)
    };
  }
  var devInfo = jwtSummary(resolved.token);
  if (response.ok) {
    var parsed = parseJsonSafe(response.body);
    var storefront = "";
    if (parsed && Array.isArray(parsed.data) && parsed.data[0]) {
      storefront = str(parsed.data[0].id).trim().toLowerCase();
    }
    if (isStorefront(storefront)) accountStorefront = storefront;
    infoLog(
      "session validation ok token=" + tokenShape(token) +
      (devInfo ? " developer=[" + devInfo + "]" : "") +
      (storefront ? " storefront=" + storefront : "")
    );
    return {
      valid: true,
      rejected: false,
      status: response.status,
      storefront: storefront,
      tokenShape: tokenShape(token),
      developer: devInfo
    };
  }
  var detail = appleFailureSummary(response.body);
  if (!detail) detail = "HTTP " + response.status;
  var rejected = response.status === 401 || response.status === 403;
  infoLog(
    "session validation failed HTTP " + response.status +
    " token=" + tokenShape(token) +
    (devInfo ? " developer=[" + devInfo + "]" : "") +
    " detail=" + detail
  );
  return {
    valid: false,
    rejected: rejected,
    status: response.status,
    error: detail,
    tokenShape: tokenShape(token),
    developer: devInfo
  };
}

/* -------------------------------------------------------------------------- */
/* storefront / account                                                       */
/* -------------------------------------------------------------------------- */

function isStorefront(value) {
  return /^[a-z]{2}$/.test(str(value));
}

function configuredStorefront() {
  var raw = str(settings.appleStorefront).trim().toLowerCase();
  if (!raw || raw === "auto") return "";
  return isStorefront(raw) ? raw : "";
}

function cookieStorefront() {
  var parts = parseCookieParts(str(settings.appleMediaUserToken));
  var value = str(parts["storefront"]).trim().toLowerCase();
  return isStorefront(value) ? value : "";
}

function accountDetailText(active) {
  if (active === true) return "Apple Music 会员";
  if (active === false) return "已登录 · 无有效订阅";
  return "已登录";
}

function loadAccount(force) {
  if (!mediaUserToken()) return null;
  if (!force && accountAttempted) return accountResult;
  accountAttempted = true;
  var body;
  try {
    body = ampGetRaw(AMP_API + "/v1/me/account?meta=subscription", true);
  } catch (error) {
    debugLog("account fetch failed: " + errorText(error));
    return null;
  }
  var parsed = parseJsonSafe(body);
  if (!parsed || typeof parsed !== "object") return null;
  var meta = parsed.meta && typeof parsed.meta === "object" ? parsed.meta : {};
  var subscription =
    meta.subscription && typeof meta.subscription === "object"
      ? meta.subscription
      : {};
  var sf = str(subscription.storefront).trim().toLowerCase();
  if (isStorefront(sf)) accountStorefront = sf;
  if (subscription.active === true) {
    accountActive = true;
  } else if (subscription.active === false) {
    accountActive = false;
  } else {
    accountActive = null;
  }
  accountResult = {
    nickname: "",
    avatar: "",
    detail: accountDetailText(accountActive),
    storefront: accountStorefront || "",
    active: accountActive
  };
  return accountResult;
}

function storefront() {
  var explicit = configuredStorefront();
  if (explicit) return explicit;
  if (!accountAttempted && mediaUserToken()) {
    try {
      loadAccount(false);
    } catch (e) {
      /* ignore account lookup failure; fall through to cookie/default */
    }
  }
  if (isStorefront(accountStorefront)) return accountStorefront;
  var cookieSf = cookieStorefront();
  if (cookieSf) return cookieSf;
  return "us";
}

function trackStorefront(trackId) {
  var info = trackInfoById[str(trackId)];
  if (info && isStorefront(info.storefront)) return info.storefront;
  return "";
}

function storefrontForTrack(trackId) {
  // An explicitly configured storefront must override the storefront
  // remembered from an earlier search result. Otherwise changing storefront
  // in settings has no effect on already-listed tracks.
  var explicit = configuredStorefront();
  if (explicit) return explicit;
  var remembered = trackStorefront(trackId);
  if (remembered) return remembered;
  return storefront();
}

function accountInfo() {
  if (!mediaUserToken()) return null;
  if (!accountAttempted) return loadAccount(false);
  if (accountResult) return accountResult;
  return loadAccount(true);
}

/* -------------------------------------------------------------------------- */
/* Apple resource mapping                                                     */
/* -------------------------------------------------------------------------- */

function resourceAttributes(resource) {
  if (!resource || typeof resource !== "object") return {};
  var attrs = resource.attributes;
  return attrs && typeof attrs === "object" ? attrs : {};
}

function artworkUrl(raw, size) {
  var value = str(raw);
  if (!value) return "";
  var dim = String(size || 600);
  return value.replace(/\{w\}/g, dim).replace(/\{h\}/g, dim);
}

function artworkRawFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  var artwork = attr.artwork;
  if (typeof artwork === "string") return artwork;
  if (artwork && typeof artwork === "object") {
    return firstText(artwork.url, artwork.src);
  }
  return firstText(attr.artworkUrl, attr.artwork_url, attr.image_url, attr.imageUrl);
}

function coverFromAttr(attr, size) {
  return artworkUrl(artworkRawFromAttr(attr), size || 600);
}

function hlsFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  var assets = attr.extendedAssetUrls || attr.extended_asset_urls;
  if (assets && typeof assets === "object") {
    var hls = firstText(
      assets.enhancedHls,
      assets.enhanced_hls,
      assets.apple_hls,
      assets.hls
    );
    if (hls) return hls;
  }
  return firstText(attr.enhancedHls, attr.enhanced_hls, attr.apple_hls);
}

function nameOfAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(attr.name, attr.title, attr.albumName, attr.album_name);
}

function artistNameOfAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  var direct = firstText(
    attr.artistName,
    attr.artist_name,
    attr.curatorName,
    attr.curator_name,
    attr.albumArtistName,
    attr.album_artist_name,
    attr.albumArtist,
    attr.album_artist
  );
  if (direct) return direct;
  if (Array.isArray(attr.artists)) {
    var names = [];
    for (var i = 0; i < attr.artists.length; i++) {
      var item = attr.artists[i];
      if (!item) continue;
      if (typeof item === "string") {
        if (item.trim()) names.push(item.trim());
      } else if (typeof item === "object") {
        var value = firstText(item.name, item.artistName, item.artist_name);
        if (value) names.push(value);
      }
    }
    if (names.length) return names.join(", ");
  }
  return firstText(attr.artist, attr.curator);
}

function releaseDateFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(attr.releaseDate, attr.release_date);
}

function genreFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  if (Array.isArray(attr.genreNames)) {
    var names = [];
    for (var i = 0; i < attr.genreNames.length; i++) {
      var name = str(attr.genreNames[i]).trim();
      if (name) names.push(name);
    }
    if (names.length) return names.join(", ");
  }
  if (Array.isArray(attr.genres)) {
    var joined = pickText(attr.genres);
    if (joined) return joined;
  }
  return firstText(attr.genre, attr.genreName, attr.genre_name);
}

function labelFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(
    attr.recordLabel,
    attr.record_label,
    attr.label,
    attr.copyright,
    attr.copyrightText
  );
}

function copyrightFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(
    attr.copyright,
    attr.copyrightText,
    attr.copyright_text,
    attr.copyrightNotice
  );
}

function editorialText(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object") {
    return firstText(value.short, value.standard, value.long, value.text);
  }
  return "";
}

function descriptionFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(
    editorialText(attr.description),
    editorialText(attr.editorialNotes),
    editorialText(attr.editorial_notes),
    attr.description
  );
}

function explicitFromAttr(attr) {
  if (!attr || typeof attr !== "object") return false;
  if (attr.contentRating === "explicit") return true;
  if (attr.contentRating === "clean" || attr.contentRating === "none") return false;
  if (attr.isExplicit === true || attr.explicit === true || attr.is_explicit === true) {
    return true;
  }
  return attr.advisory === "explicit" || attr.advisory === true;
}

function durationMsFromAttr(attr) {
  if (!attr || typeof attr !== "object") return 0;
  var raw = attr.durationInMillis;
  if (raw === undefined || raw === null) raw = attr.durationMs;
  if (raw === undefined || raw === null) raw = attr.duration_ms;
  if (raw === undefined || raw === null) raw = attr.duration;
  var n = toNumber(raw, 0);
  if (n <= 0) return 0;
  return Math.round(n);
}

function composerFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  if (Array.isArray(attr.composers)) return pickText(attr.composers);
  return firstText(attr.composerName, attr.composer_name, attr.composer);
}

function commentFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  return firstText(
    editorialText(attr.editorialNotes),
    editorialText(attr.editorial_notes),
    attr.comment,
    attr.description
  );
}

function albumTypeFromAttr(attr) {
  var raw = firstText(
    attr && attr.albumType,
    attr && attr.album_type,
    attr && attr.collectionType,
    attr && attr.collection_type
  ).toLowerCase();
  if (raw === "ep" || raw === "single" || raw === "album" || raw === "playlist" || raw === "compilation") {
    return raw;
  }
  return "album";
}

function trackInfoFor(resource, sf) {
  var id = resource && resource.id ? str(resource.id) : "";
  if (!id) return null;
  var attr = resourceAttributes(resource);
  var existing = trackInfoById[id] || {};
  var info = {
    id: id,
    name: nameOfAttr(attr) || existing.name || "",
    artist: artistNameOfAttr(attr) || existing.artist || "",
    album: firstText(attr.albumName, attr.album_name) || existing.album || "",
    cover: coverFromAttr(attr, 600) || existing.cover || "",
    durationMs: durationMsFromAttr(attr) || existing.durationMs || 0,
    isrc: firstText(attr.isrc) || existing.isrc || "",
    hls: hlsFromAttr(attr) || existing.hls || "",
    storefront: isStorefront(sf) ? sf : existing.storefront || "",
    data: existing.data || ""
  };
  trackInfoById[id] = info;
  trimCache(trackInfoById, TRACK_INFO_MAX);
  return info;
}

function rememberTrackResource(resource, sf) {
  return trackInfoFor(resource, sf);
}

function makeTrackFromResource(resource, sf, extra) {
  if (!resource || !resource.id) return null;
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  if (!name) return null;

  var info = trackInfoFor(resource, sf);
  var artists = artistNameOfAttr(attr);
  var albumName = firstText(attr.albumName, attr.album_name);
  var cover = coverFromAttr(attr, 600) || (info && info.cover) || "";
  var duration = durationMsFromAttr(attr);
  var isrc = firstText(attr.isrc);
  var trackSf = isStorefront(sf) ? sf : info && info.storefront ? info.storefront : "";

  var out = {
    id: id,
    name: name,
    artists: artists,
    album_name: albumName,
    album_artist: firstText(attr.albumArtistName, attr.album_artist_name) || artists,
    duration_ms: duration,
    images: cover,
    cover_url: cover,
    isrc: isrc,
    source: EXT_SOURCE,
    apple_music_id: id,
    release_date: releaseDateFromAttr(attr),
    genre: genreFromAttr(attr),
    label: labelFromAttr(attr),
    copyright: copyrightFromAttr(attr),
    explicit: explicitFromAttr(attr),
    track_number: intValue(attr.trackNumber !== undefined ? attr.trackNumber : attr.track_number, 0),
    disc_number: intValue(attr.discNumber !== undefined ? attr.discNumber : attr.disc_number, 0),
    total_tracks: intValue(attr.trackCount !== undefined ? attr.trackCount : attr.track_count, 0),
    composer: composerFromAttr(attr),
    comment: commentFromAttr(attr),
    storefront: trackSf
  };

  if (extra && typeof extra === "object") {
    for (var key in extra) {
      if (hasOwn(extra, key) && extra[key] !== undefined && extra[key] !== null) {
        out[key] = extra[key];
      }
    }
  }

  if (info) {
    info.name = name;
    info.artist = artists;
    info.album = albumName;
    info.cover = cover;
    info.durationMs = duration;
    info.isrc = isrc;
    info.storefront = trackSf || info.storefront;
    trackInfoById[id] = info;
  }
  return out;
}

function makeAlbumResult(resource, sf, extra) {
  if (!resource || !resource.id) return null;
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  if (!name) return null;
  var artists = artistNameOfAttr(attr);
  var cover = coverFromAttr(attr, 300);
  var albumType = albumTypeFromAttr(attr);
  var trackCount = intValue(attr.trackCount !== undefined ? attr.trackCount : attr.track_count, 0);
  var out = {
    id: id,
    name: name,
    artists: artists,
    subtitle: artists,
    item_type: "album",
    cover_url: cover,
    images: cover,
    album_name: name,
    album_type: albumType,
    release_date: releaseDateFromAttr(attr),
    duration_ms: 0,
    is_top_result: false,
    source: EXT_SOURCE,
    isrc: "",
    explicit: explicitFromAttr(attr),
    genre: genreFromAttr(attr),
    label: labelFromAttr(attr),
    copyright: copyrightFromAttr(attr),
    apple_music_id: id,
    track_count: trackCount,
    total_tracks: trackCount,
    description: descriptionFromAttr(attr),
    storefront: isStorefront(sf) ? sf : ""
  };
  if (extra && typeof extra === "object") {
    for (var key in extra) {
      if (hasOwn(extra, key) && extra[key] !== undefined) out[key] = extra[key];
    }
  }
  return out;
}

function makePlaylistSummary(resource, sf, extra) {
  if (!resource || !resource.id) return null;
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  if (!name) return null;
  var artists = artistNameOfAttr(attr);
  var cover = coverFromAttr(attr, 300);
  var trackCount = intValue(attr.trackCount !== undefined ? attr.trackCount : attr.track_count, 0);
  var out = {
    id: id,
    name: name,
    artists: artists,
    subtitle: artists,
    item_type: "playlist",
    cover_url: cover,
    cover: cover,
    images: cover,
    album_name: name,
    album_type: "playlist",
    release_date: releaseDateFromAttr(attr),
    duration_ms: 0,
    is_top_result: false,
    source: EXT_SOURCE,
    isrc: "",
    apple_music_id: id,
    track_count: trackCount,
    trackCount: trackCount,
    total_tracks: trackCount,
    description: descriptionFromAttr(attr),
    link: firstText(attr.url),
    storefront: isStorefront(sf) ? sf : ""
  };
  if (extra && typeof extra === "object") {
    for (var key in extra) {
      if (hasOwn(extra, key) && extra[key] !== undefined) out[key] = extra[key];
    }
  }
  return out;
}

function makeArtistResult(resource, sf, extra) {
  if (!resource || !resource.id) return null;
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  if (!name) return null;
  var cover = coverFromAttr(attr, 600);
  var out = {
    id: id,
    name: name,
    artists: "",
    subtitle: "Artist",
    item_type: "artist",
    cover_url: cover,
    images: cover,
    image_url: cover,
    album_name: "",
    album_type: "",
    release_date: "",
    duration_ms: 0,
    is_top_result: false,
    source: EXT_SOURCE,
    isrc: "",
    apple_music_id: id,
    storefront: isStorefront(sf) ? sf : ""
  };
  if (extra && typeof extra === "object") {
    for (var key in extra) {
      if (hasOwn(extra, key) && extra[key] !== undefined) out[key] = extra[key];
    }
  }
  return out;
}

function searchResultFromTrack(track) {
  if (!track) return null;
  var out = {};
  for (var key in track) {
    if (hasOwn(track, key)) out[key] = track[key];
  }
  out.item_type = "track";
  out.cover_url = track.cover_url || track.images || "";
  out.subtitle = track.artists || "";
  out.is_top_result = false;
  return out;
}

function parseResourceResponse(body) {
  var parsed = parseJsonSafe(body);
  if (!parsed || !parsed.data) return [];
  if (Array.isArray(parsed.data)) {
    var out = [];
    for (var i = 0; i < parsed.data.length; i++) {
      if (parsed.data[i] && typeof parsed.data[i] === "object") out.push(parsed.data[i]);
    }
    return out;
  }
  if (typeof parsed.data === "object") return [parsed.data];
  return [];
}

function parseResourceListResponse(body) {
  return parseResourceResponse(body);
}

function getRelationshipData(resource, key) {
  if (!resource || !resource.relationships) return [];
  var rel = resource.relationships[key];
  if (!rel || !Array.isArray(rel.data)) return [];
  var out = [];
  for (var i = 0; i < rel.data.length; i++) {
    if (rel.data[i] && typeof rel.data[i] === "object") out.push(rel.data[i]);
  }
  return out;
}

function mapResourcesToTracks(resources, sf, extraFactory) {
  var out = [];
  if (!Array.isArray(resources)) return out;
  for (var i = 0; i < resources.length; i++) {
    var resource = resources[i];
    if (!resource || !resource.id) continue;
    var extra = typeof extraFactory === "function" ? extraFactory(resource, i) : null;
    var track = makeTrackFromResource(resource, sf, extra);
    if (track) out.push(track);
  }
  return out;
}

function makeAlbumCollection(resource, trackResources, sf) {
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  var artists = artistNameOfAttr(attr);
  var cover = coverFromAttr(attr, 300);
  var tracks = mapResourcesToTracks(trackResources, sf);
  var trackCount = intValue(attr.trackCount !== undefined ? attr.trackCount : attr.track_count, 0);
  return {
    id: id,
    name: name,
    artists: artists,
    owner: artists,
    cover_url: cover,
    images: cover,
    album_type: albumTypeFromAttr(attr),
    release_date: releaseDateFromAttr(attr),
    label: labelFromAttr(attr),
    copyright: copyrightFromAttr(attr),
    genre: genreFromAttr(attr),
    track_count: trackCount > 0 ? trackCount : tracks.length,
    total_tracks: trackCount > 0 ? trackCount : tracks.length,
    description: descriptionFromAttr(attr),
    link: firstText(attr.url),
    tracks: tracks,
    source: EXT_SOURCE,
    apple_music_id: id
  };
}

function makePlaylistCollection(resource, trackResources, sf) {
  var attr = resourceAttributes(resource);
  var id = str(resource.id);
  var name = nameOfAttr(attr);
  var artists = artistNameOfAttr(attr);
  var cover = coverFromAttr(attr, 300);
  var tracks = mapResourcesToTracks(trackResources, sf);
  var declaredCount = intValue(attr.trackCount !== undefined ? attr.trackCount : attr.track_count, 0);
  var trackCount =
    declaredCount === 0 || tracks.length > declaredCount ? tracks.length : declaredCount;
  return {
    id: id,
    name: name,
    artists: artists,
    owner: artists,
    cover_url: cover,
    cover: cover,
    images: cover,
    album_type: "playlist",
    release_date: releaseDateFromAttr(attr),
    description: descriptionFromAttr(attr),
    link: firstText(attr.url),
    track_count: trackCount,
    trackCount: trackCount,
    total_tracks: trackCount,
    tracks: tracks,
    source: EXT_SOURCE,
    apple_music_id: id
  };
}

function makeAlbumRef(resource, sf) {
  if (!resource || !resource.id) return null;
  var attr = resourceAttributes(resource);
  var name = nameOfAttr(attr);
  if (!name) return null;
  var cover = coverFromAttr(attr, 300);
  return {
    id: str(resource.id),
    name: name,
    artists: artistNameOfAttr(attr),
    cover_url: cover,
    images: cover,
    album_type: albumTypeFromAttr(attr),
    release_date: releaseDateFromAttr(attr),
    source: EXT_SOURCE,
    storefront: isStorefront(sf) ? sf : ""
  };
}

/* -------------------------------------------------------------------------- */
/* Search / charts / feeds                                                    */
/* -------------------------------------------------------------------------- */

function searchCatalog(storefrontCode, term, types, limit, extend) {
  var params = {
    "term": term,
    "types": types,
    "limit": String(limit)
  };
  if (extend) params["extend"] = "extendedAssetUrls";
  var body = ampGet(
    "/v1/catalog/" + storefrontCode + "/search",
    params,
    false
  );
  var parsed = parseJsonSafe(body);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Apple Music search returned invalid JSON");
  }
  var results = parsed.results;
  return results && typeof results === "object" ? results : {};
}

function sectionData(section) {
  return section && Array.isArray(section.data) ? section.data : [];
}

function searchSongsInternal(term, sf, limit) {
  var query = str(term).trim();
  if (!query) return [];
  var safeLimit = intValue(limit, 30);
  if (safeLimit <= 0) safeLimit = 30;
  if (safeLimit > 30) safeLimit = 30;
  var results = searchCatalog(sf, query, "songs", safeLimit, true);
  var list = sectionData(results.songs);
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var track = makeTrackFromResource(list[i], sf);
    if (track) out.push(track);
  }
  return out;
}

function searchAlbumsInternal(term, sf, limit) {
  var query = str(term).trim();
  if (!query) return [];
  var safeLimit = intValue(limit, 20);
  if (safeLimit <= 0) safeLimit = 20;
  if (safeLimit > 50) safeLimit = 50;
  var results = searchCatalog(sf, query, "albums", safeLimit, true);
  var list = sectionData(results.albums);
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var album = makeAlbumResult(list[i], sf);
    if (album) out.push(album);
  }
  return out;
}

function searchPlaylistsInternal(term, sf, limit) {
  var query = str(term).trim();
  if (!query) return [];
  var safeLimit = intValue(limit, 50);
  if (safeLimit <= 0) safeLimit = 50;
  if (safeLimit > 50) safeLimit = 50;
  var results = searchCatalog(sf, query, "playlists", safeLimit, false);
  var list = sectionData(results.playlists);
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var playlist = makePlaylistSummary(list[i], sf);
    if (playlist) out.push(playlist);
  }
  return out;
}

function searchArtistsInternal(term, sf, limit) {
  var query = str(term).trim();
  if (!query) return [];
  var safeLimit = intValue(limit, 20);
  if (safeLimit <= 0) safeLimit = 20;
  if (safeLimit > 50) safeLimit = 50;
  var results = searchCatalog(sf, query, "artists", safeLimit, false);
  var list = sectionData(results.artists);
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var artist = makeArtistResult(list[i], sf);
    if (artist) out.push(artist);
  }
  return out;
}

function searchTracks(query, limit) {
  var term = str(query).trim();
  if (!term) return [];
  var sf = storefront();
  return searchSongsInternal(term, sf, limit === undefined ? 30 : limit);
}

function customSearch(query, options) {
  var term = str(query).trim();
  if (!term) return [];
  options = options && typeof options === "object" ? options : {};
  var filter = str(options.filter || "all").trim().toLowerCase();
  var sf = storefront();
  var out = [];

  if (filter === "track" || filter === "tracks" || filter === "song" || filter === "songs") {
    var tracks = searchSongsInternal(term, sf, 30);
    for (var t = 0; t < tracks.length; t++) {
      var trackItem = searchResultFromTrack(tracks[t]);
      if (trackItem) out.push(trackItem);
    }
    return out;
  }
  if (filter === "album" || filter === "albums") {
    return searchAlbumsInternal(term, sf, 20);
  }
  if (filter === "playlist" || filter === "playlists") {
    return searchPlaylistsInternal(term, sf, 50);
  }
  if (filter === "artist" || filter === "artists") {
    return searchArtistsInternal(term, sf, 20);
  }

  var results = searchCatalog(
    sf,
    term,
    "songs,albums,artists,playlists",
    20,
    true
  );
  var songData = sectionData(results.songs);
  for (var s = 0; s < songData.length; s++) {
    var track = makeTrackFromResource(songData[s], sf);
    var trackResult = searchResultFromTrack(track);
    if (trackResult) out.push(trackResult);
  }
  var albumData = sectionData(results.albums);
  for (var a = 0; a < albumData.length; a++) {
    var album = makeAlbumResult(albumData[a], sf);
    if (album) out.push(album);
  }
  var artistData = sectionData(results.artists);
  for (var r = 0; r < artistData.length; r++) {
    var artist = makeArtistResult(artistData[r], sf);
    if (artist) out.push(artist);
  }
  var playlistData = sectionData(results.playlists);
  for (var p = 0; p < playlistData.length; p++) {
    var playlist = makePlaylistSummary(playlistData[p], sf);
    if (playlist) out.push(playlist);
  }
  return out;
}

function getSearchSuggestions(query) {
  var term = str(query).trim();
  if (!term) return [];
  try {
    var sf = storefront();
    var results = searchCatalog(
      sf,
      term,
      "songs,artists,albums,playlists",
      5,
      false
    );
    var out = [];
    function add(value) {
      var text = str(value).trim();
      if (text && out.indexOf(text) < 0 && out.length < 10) out.push(text);
    }
    var songs = sectionData(results.songs);
    for (var i = 0; i < songs.length; i++) {
      var attr = resourceAttributes(songs[i]);
      var name = nameOfAttr(attr);
      var artist = artistNameOfAttr(attr);
      add(name);
      if (name && artist) add(name + " - " + artist);
    }
    var artists = sectionData(results.artists);
    for (var a = 0; a < artists.length; a++) {
      add(nameOfAttr(resourceAttributes(artists[a])));
    }
    var albums = sectionData(results.albums);
    for (var b = 0; b < albums.length; b++) {
      add(nameOfAttr(resourceAttributes(albums[b])));
    }
    var playlists = sectionData(results.playlists);
    for (var c = 0; c < playlists.length; c++) {
      add(nameOfAttr(resourceAttributes(playlists[c])));
    }
    return out;
  } catch (e) {
    debugLog("suggestions failed: " + errorText(e));
    return [];
  }
}

function parseChartEntries(body, media) {
  var parsed = parseJsonSafe(body);
  if (!parsed || typeof parsed !== "object") return null;
  var results = parsed.results;
  if (!results || typeof results !== "object") return null;
  var section = results[media];
  if (!Array.isArray(section)) return null;
  var out = [];
  for (var i = 0; i < section.length; i++) {
    var item = section[i];
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item.data)) {
      for (var j = 0; j < item.data.length; j++) {
        if (item.data[j] && typeof item.data[j] === "object") out.push(item.data[j]);
      }
    } else if (item.id) {
      out.push(item);
    }
  }
  return out;
}

function chartEntries(ref) {
  var key = ref.feed + ":" + ref.media + ":" + ref.storefront;
  var cached = chartCache[key];
  var now = Date.now();
  if (
    cached &&
    cached.entries &&
    cached.entries.length > 0 &&
    now - cached.at < CHART_CACHE_MS
  ) {
    return cached.entries;
  }
  var body = ampGet(
    "/v1/catalog/" + ref.storefront + "/charts",
    {
      "types": ref.media,
      "limit": "100",
      "extend": "extendedAssetUrls"
    },
    false
  );
  var entries = parseChartEntries(body, ref.media);
  if (entries === null) {
    throw new Error("apple chart " + key + " is empty");
  }
  chartCache[key] = { at: Date.now(), entries: entries };
  return entries;
}

function chartRefId(ref) {
  return ref.feed + ":" + ref.media + ":" + ref.storefront;
}

function fetchChartSongs(ref, limit) {
  var entries = chartEntries(ref);
  var max = intValue(limit, 100);
  if (max < 0) max = 0;
  var selected = entries.slice(0, max);
  if (!selected.length) {
    throw new Error("apple toplist " + chartRefId(ref) + " is empty");
  }
  var out = [];
  for (var i = 0; i < selected.length; i++) {
    var track = makeTrackFromResource(selected[i], ref.storefront, {
      chart: ref.feed,
      rank: i + 1,
      toplist_id: chartRefId(ref)
    });
    if (track) out.push(track);
  }
  return out;
}

function getHomeFeed(forceRefresh, profile) {
  if (forceRefresh === true) chartCache = {};
  var sf = storefront();
  var shelves = [];

  try {
    var songEntries = chartEntries({
      feed: "most-played",
      media: "songs",
      storefront: sf
    });
    var songItems = [];
    for (var i = 0; i < songEntries.length && songItems.length < 40; i++) {
      var track = makeTrackFromResource(songEntries[i], sf);
      var item = searchResultFromTrack(track);
      if (item) songItems.push(item);
    }
    if (songItems.length) {
      shelves.push({
        title: "song mixes",
        layout: "list",
        action: "play_all",
        more_browse_id: "",
        more_params: "",
        items: songItems
      });
    }
  } catch (error) {
    debugLog("home songs shelf failed: " + errorText(error));
  }

  try {
    var albumEntries = chartEntries({
      feed: "most-played",
      media: "albums",
      storefront: sf
    });
    var albumItems = [];
    for (var a = 0; a < albumEntries.length && albumItems.length < 12; a++) {
      var album = makeAlbumResult(albumEntries[a], sf);
      if (album) albumItems.push(album);
    }
    if (albumItems.length) {
      shelves.push({
        title: "albums for you",
        layout: "carousel",
        action: "",
        more_browse_id: "",
        more_params: "",
        items: albumItems
      });
    }

    var newReleaseItems = [];
    for (var n = 12; n < albumEntries.length && newReleaseItems.length < 20; n++) {
      var newAlbum = makeAlbumResult(albumEntries[n], sf);
      if (newAlbum) newReleaseItems.push(newAlbum);
    }
    if (!newReleaseItems.length) {
      newReleaseItems = albumItems.slice(0);
    }
    if (newReleaseItems.length) {
      shelves.push({
        title: "new releases",
        layout: "carousel",
        action: "more",
        more_browse_id: "apple-new-releases",
        more_params: "",
        items: newReleaseItems
      });
    }
  } catch (error) {
    debugLog("home albums shelf failed: " + errorText(error));
  }

  return {
    shelves: shelves,
    region: sf.toUpperCase(),
    updatedAtMs: Date.now()
  };
}

function getNewReleases(browseId, params, profile) {
  var sf = storefront();
  var items = [];
  try {
    var entries = chartEntries({
      feed: "most-played",
      media: "albums",
      storefront: sf
    });
    for (var i = 0; i < entries.length && items.length < 50; i++) {
      var album = makeAlbumResult(entries[i], sf);
      if (album) items.push(album);
    }
  } catch (error) {
    debugLog("new releases failed: " + errorText(error));
  }
  return { items: items };
}

function languageStorefront(language) {
  var raw = str(language).trim().toLowerCase();
  if (!raw) return "";
  if (/^[a-z]{2}$/.test(raw) && isStorefront(raw)) return raw;
  if (raw.indexOf("粤") >= 0 || raw.indexOf("cantonese") >= 0 || raw.indexOf("hong kong") >= 0) {
    return "hk";
  }
  if (raw.indexOf("台湾") >= 0 || raw.indexOf("台灣") >= 0 || raw.indexOf("taiwan") >= 0) {
    return "tw";
  }
  if (raw.indexOf("中") >= 0 || raw.indexOf("华语") >= 0 || raw.indexOf("華語") >= 0 ||
      raw.indexOf("国语") >= 0 || raw.indexOf("國語") >= 0 || raw.indexOf("chinese") >= 0 ||
      raw.indexOf("mandarin") >= 0 || raw.indexOf("c-pop") >= 0) {
    return "cn";
  }
  if (raw.indexOf("日本") >= 0 || raw.indexOf("日语") >= 0 || raw.indexOf("日語") >= 0 ||
      raw.indexOf("japanese") >= 0 || raw.indexOf("j-pop") >= 0) {
    return "jp";
  }
  if (raw.indexOf("韩国") >= 0 || raw.indexOf("韓國") >= 0 || raw.indexOf("韩语") >= 0 ||
      raw.indexOf("韓語") >= 0 || raw.indexOf("korean") >= 0 || raw.indexOf("k-pop") >= 0) {
    return "kr";
  }
  if (raw.indexOf("english") >= 0 || raw.indexOf("英语") >= 0 || raw.indexOf("英語") >= 0 ||
      raw.indexOf("国际") >= 0 || raw.indexOf("國際") >= 0) {
    return "us";
  }
  return "";
}

function getLanguageFeed(language, forceRefresh, profile) {
  if (forceRefresh === true) chartCache = {};
  var sf = languageStorefront(language) || storefront();
  var songs = [];
  var albums = [];

  try {
    var songEntries = chartEntries({
      feed: "most-played",
      media: "songs",
      storefront: sf
    });
    for (var i = 0; i < songEntries.length && songs.length < 30; i++) {
      var track = makeTrackFromResource(songEntries[i], sf);
      var item = searchResultFromTrack(track);
      if (item) songs.push(item);
    }
  } catch (error) {
    debugLog("language feed songs failed: " + errorText(error));
  }

  try {
    var albumEntries = chartEntries({
      feed: "most-played",
      media: "albums",
      storefront: sf
    });
    for (var a = 0; a < albumEntries.length && albums.length < 20; a++) {
      var album = makeAlbumResult(albumEntries[a], sf);
      if (album) albums.push(album);
    }
  } catch (error) {
    debugLog("language feed albums failed: " + errorText(error));
  }

  return { songs: songs, albums: albums };
}

function getRecommendations(seedId, limit, exclude, profile) {
  var seed = str(seedId).trim();
  if (!seed) return [];
  var max = intValue(limit, 15);
  if (max <= 0) max = 15;
  var excluded = {};
  if (Array.isArray(exclude)) {
    for (var i = 0; i < exclude.length; i++) excluded[str(exclude[i])] = true;
  }
  excluded[seed] = true;

  var seen = {};
  var out = [];
  function addTrack(track) {
    if (!track || !track.id) return;
    var id = str(track.id);
    if (seen[id] || excluded[id]) return;
    seen[id] = true;
    out.push(track);
  }

  var info = trackInfoById[seed];
  var artist = info && info.artist ? info.artist : "";
  var title = info && info.name ? info.name : "";
  if (!artist) {
    try {
      var seedTrack = getTrack(seed);
      if (seedTrack) {
        artist = seedTrack.artists || "";
        title = title || seedTrack.name || "";
      }
    } catch (e) {
      /* ignore */
    }
  }

  var sf = trackStorefront(seed) || storefront();
  var queries = [];
  if (artist) queries.push(artist);
  if (title && artist) queries.push(title + " " + artist);
  if (title && !artist) queries.push(title);

  for (var q = 0; q < queries.length && out.length < max; q++) {
    try {
      var tracks = searchSongsInternal(queries[q], sf, 25);
      for (var t = 0; t < tracks.length && out.length < max; t++) {
        addTrack(tracks[t]);
      }
    } catch (error) {
      debugLog("recommendations query failed: " + errorText(error));
      if (isAppleRateLimitError(error)) return out;
    }
  }

  if (out.length < max) {
    try {
      var chart = fetchChartSongs(
        { feed: "most-played", media: "songs", storefront: sf },
        100
      );
      for (var c = 0; c < chart.length && out.length < max; c++) {
        addTrack(chart[c]);
      }
    } catch (error) {
      debugLog("recommendations chart failed: " + errorText(error));
      if (isAppleRateLimitError(error)) return out;
    }
  }

  return out.slice(0, max);
}

function checkAvailability(isrc, trackName, artistName) {
  var sf = storefront();
  var queries = [];
  if (isrc) queries.push(str(isrc));
  if (trackName) {
    var query = str(trackName).trim();
    if (artistName) query += " " + str(artistName).trim();
    if (query.trim()) queries.push(query.trim());
  }
  for (var i = 0; i < queries.length; i++) {
    try {
      var tracks = searchSongsInternal(queries[i], sf, 10);
      for (var t = 0; t < tracks.length; t++) {
        var track = tracks[t];
        if (!track || !track.id) continue;
        if (isrc && track.isrc && str(track.isrc).toLowerCase() !== str(isrc).toLowerCase()) {
          continue;
        }
        return {
          available: true,
          track_id: track.id,
          quality: "Auto"
        };
      }
      if (tracks.length > 0) {
        return {
          available: true,
          track_id: tracks[0].id,
          quality: "Auto"
        };
      }
    } catch (error) {
      debugLog("availability search failed: " + errorText(error));
    }
  }
  return { available: false };
}

/* -------------------------------------------------------------------------- */
/* Track / album / playlist / artist                                          */
/* -------------------------------------------------------------------------- */

function fallbackTrackFromInfo(info) {
  if (!info) return null;
  return {
    id: info.id,
    name: info.name || "",
    artists: info.artist || "",
    album_name: info.album || "",
    duration_ms: info.durationMs || 0,
    images: info.cover || "",
    cover_url: info.cover || "",
    isrc: info.isrc || "",
    source: EXT_SOURCE,
    apple_music_id: info.id,
    storefront: info.storefront || ""
  };
}

function getTrack(trackId) {
  var id = str(trackId).trim();
  if (!id) return null;
  var sf = storefrontForTrack(id) || storefront();
  try {
    var body = ampGet(
      "/v1/catalog/" + sf + "/songs/" + encodeURIComponent(id),
      {
        "extend": "extendedAssetUrls",
        "include": "lyrics,albums"
      },
      false
    );
    var resources = parseResourceResponse(body);
    if (resources.length) {
      var track = makeTrackFromResource(resources[0], sf);
      if (track) return track;
    }
  } catch (error) {
    debugLog("getTrack failed: " + errorText(error));
  }
  var info = trackInfoById[id];
  return info && (info.name || info.hls)
    ? fallbackTrackFromInfo(info)
    : null;
}

function getPlaylist(playlistId) {
  var id = str(playlistId).trim();
  if (!id) return null;
  var sf = storefront();
  var body = ampGet(
    "/v1/catalog/" + sf + "/playlists/" + encodeURIComponent(id),
    {
      "limit[tracks]": String(APPLE_TRACK_PAGE),
      "extend": "extendedAssetUrls"
    },
    false
  );
  var resources = parseResourceResponse(body);
  var resource = resources.length ? resources[0] : null;
  if (!resource) {
    throw new Error("apple playlist not found: " + id);
  }

  var firstTracks = getRelationshipData(resource, "tracks");
  var allTracks = firstTracks.slice(0);
  if (firstTracks.length >= APPLE_TRACK_PAGE) {
    var offset = firstTracks.length;
    var guard = 0;
    while (guard < 30) {
      var page;
      try {
        var pageBody = ampGet(
          "/v1/catalog/" + sf + "/playlists/" + encodeURIComponent(id) + "/tracks",
          {
            "limit": String(APPLE_TRACK_PAGE),
            "offset": String(offset),
            "extend": "extendedAssetUrls"
          },
          false
        );
        page = parseResourceListResponse(pageBody);
      } catch (error) {
        debugLog("playlist page failed: " + errorText(error));
        break;
      }
      if (!page || !page.length) break;
      for (var i = 0; i < page.length; i++) allTracks.push(page[i]);
      offset += page.length;
      guard++;
      if (page.length < APPLE_TRACK_PAGE) break;
    }
  }
  return makePlaylistCollection(resource, allTracks, sf);
}

function getAlbum(albumId) {
  var id = str(albumId).trim();
  if (!id) return null;
  var sf = storefront();
  var body = ampGet(
    "/v1/catalog/" + sf + "/albums/" + encodeURIComponent(id),
    {
      "extend": "extendedAssetUrls",
      "extend[songs]": "extendedAssetUrls"
    },
    false
  );
  var resources = parseResourceResponse(body);
  var resource = resources.length ? resources[0] : null;
  if (!resource) {
    throw new Error("apple album not found: " + id);
  }
  var tracks = getRelationshipData(resource, "tracks");
  return makeAlbumCollection(resource, tracks, sf);
}

function getArtist(artistId) {
  var id = str(artistId).trim();
  if (!id) return null;
  var sf = storefront();
  var body = ampGet(
    "/v1/catalog/" + sf + "/artists/" + encodeURIComponent(id),
    {
      "include": "albums,songs",
      "extend": "extendedAssetUrls",
      "limit[albums]": "25",
      "limit[songs]": "10"
    },
    false
  );
  var resources = parseResourceResponse(body);
  var resource = resources.length ? resources[0] : null;
  if (!resource) {
    return {
      id: id,
      name: "",
      image_url: "",
      images: "",
      top_songs: [],
      albums: [],
      source: EXT_SOURCE
    };
  }
  var attr = resourceAttributes(resource);
  var name = nameOfAttr(attr);
  var image = coverFromAttr(attr, 600);
  var albumResources = getRelationshipData(resource, "albums");
  var songResources = getRelationshipData(resource, "songs");

  if (!albumResources.length && name) {
    try {
      var albumResults = searchCatalog(sf, name, "albums", 20, true);
      albumResources = sectionData(albumResults.albums);
    } catch (error) {
      debugLog("artist albums fallback failed: " + errorText(error));
    }
  }
  if (!songResources.length && name) {
    try {
      var songResults = searchCatalog(sf, name, "songs", 15, true);
      songResources = sectionData(songResults.songs);
    } catch (error) {
      debugLog("artist songs fallback failed: " + errorText(error));
    }
  }

  var topSongs = mapResourcesToTracks(songResources, sf).slice(0, 10);
  var albums = [];
  for (var i = 0; i < albumResources.length && albums.length < 25; i++) {
    var album = makeAlbumRef(albumResources[i], sf);
    if (album) albums.push(album);
  }
  return {
    id: id,
    name: name,
    image_url: image,
    images: image,
    top_songs: topSongs,
    albums: albums,
    source: EXT_SOURCE
  };
}

/* -------------------------------------------------------------------------- */
/* Lyrics: Apple TTML -> enhanced LRC                                         */
/* -------------------------------------------------------------------------- */

function decodeTtmlEntities(text) {
  return str(text).replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, function (match, code) {
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return "\"";
    return "'";
  });
}

function parseTtmlTime(value) {
  var cleaned = str(value).trim().replace(/s$/, "");
  if (!cleaned) return -1;
  var parts = cleaned.split(":").reverse();
  var seconds = 0;
  var multiplier = 1;
  for (var i = 0; i < parts.length; i++) {
    var part = str(parts[i]).trim();
    if (!part) return -1;
    var parsed = Number(part);
    if (!isFinite(parsed)) return -1;
    seconds += parsed * multiplier;
    multiplier *= 60;
  }
  return Math.trunc(seconds * 1000);
}

function padNumber(value, width) {
  var text = String(value);
  while (text.length < width) text = "0" + text;
  return text;
}

function formatTtmlTime(milliseconds) {
  var ms = Math.max(0, Math.trunc(toNumber(milliseconds, 0)));
  var minutes = Math.floor(ms / 60000);
  var seconds = Math.floor((ms % 60000) / 1000);
  var millis = ms % 1000;
  return padNumber(minutes, 2) + ":" + padNumber(seconds, 2) + "." + padNumber(millis, 3);
}

function convertTtmlToLrc(ttml) {
  var source = str(ttml);
  if (!source.trim()) return ttml;
  var lines = [];
  var lineRegex = /<p\b[^>]*\bbegin="([^"]+)"[^>]*>([\s\S]*?)<\/p>/g;
  var lineMatch;
  while ((lineMatch = lineRegex.exec(source)) !== null) {
    var lineStart = parseTtmlTime(lineMatch[1]);
    if (lineStart < 0) continue;
    var content = lineMatch[2];
    var words = [];
    var wordRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/g;
    var wordMatch;
    while ((wordMatch = wordRegex.exec(content)) !== null) {
      words.push({
        attrs: wordMatch[1],
        text: wordMatch[2],
        index: wordMatch.index,
        end: wordRegex.lastIndex
      });
      if (wordMatch.index === wordRegex.lastIndex) wordRegex.lastIndex++;
    }

    if (!words.length) {
      var plain = content
        .replace(/<span\b([^>]*)>([\s\S]*?)<\/span>/g, "")
        .replace(/<[^>]+>/g, "");
      var plainText = decodeTtmlEntities(plain).trim();
      if (!plainText) continue;
      lines.push("[" + formatTtmlTime(lineStart) + "]" + plainText);
      continue;
    }

    var lineOut = "[" + formatTtmlTime(lineStart) + "]";
    var wordCount = 0;
    for (var i = 0; i < words.length; i++) {
      var word = words[i];
      var attrs = word.attrs;
      var wordText = decodeTtmlEntities(word.text).trim();
      if (!wordText) continue;
      var beginMatch = /\bbegin="([^"]*)"/.exec(attrs);
      var wordStart = parseTtmlTime(beginMatch ? beginMatch[1] : "");
      if (wordStart < 0) wordStart = lineStart;
      lineOut += "<" + formatTtmlTime(wordStart) + ">" + wordText;

      var next = i + 1 < words.length ? words[i + 1] : null;
      if (next) {
        var gap = content.substring(word.end, next.index);
        if (gap.length > 0) {
          lineOut += gap.trim() === "" ? " " : decodeTtmlEntities(gap).trim();
        }
      }
      var endMatch = /\bend="([^"]*)"/.exec(attrs);
      var wordEnd = parseTtmlTime(endMatch ? endMatch[1] : "");
      if (wordEnd > wordStart) {
        lineOut += "</" + formatTtmlTime(wordEnd) + ">";
      }
      wordCount++;
    }
    if (wordCount === 0) continue;
    lines.push(lineOut);
  }
  if (!lines.length) return ttml;
  return lines.join("\n").replace(/\n+$/, "");
}

function ttmlTextFromAttr(attr) {
  if (!attr || typeof attr !== "object") return "";
  var direct = str(attr.ttml).trim();
  if (direct) return attr.ttml;
  var localized = attr.ttmlLocalizations;
  if (typeof localized === "string") {
    return localized.trim() ? localized : "";
  }
  if (Array.isArray(localized)) {
    for (var i = 0; i < localized.length; i++) {
      var entry = localized[i];
      if (typeof entry === "string" && entry.trim()) return entry;
      if (entry && typeof entry === "object") {
        var value = firstText(entry.ttml, entry.value, entry.text);
        if (value) return value;
      }
    }
  } else if (localized && typeof localized === "object") {
    if (typeof localized.ttml === "string" && localized.ttml.trim()) return localized.ttml;
    var keys = Object.keys(localized);
    for (var k = 0; k < keys.length; k++) {
      var candidate = localized[keys[k]];
      if (typeof candidate === "string" && candidate.trim()) return candidate;
      if (candidate && typeof candidate === "object" && typeof candidate.ttml === "string" && candidate.ttml.trim()) {
        return candidate.ttml;
      }
    }
  }
  return "";
}

function appleNativeLyrics(trackId, sf) {
  for (var i = 0; i < APPLE_LYRIC_ENDPOINTS.length; i++) {
    var endpoint = APPLE_LYRIC_ENDPOINTS[i];
    var body;
    try {
      body = ampGet(
        "/v1/catalog/" + sf + "/songs/" + encodeURIComponent(trackId) + "/" + endpoint,
        { "extend": "ttmlLocalizations" },
        true
      );
    } catch (error) {
      debugLog("native lyrics " + endpoint + " failed: " + errorText(error));
      if (isAppleRateLimitError(error)) break;
      continue;
    }
    var resources = parseResourceResponse(body);
    if (!resources.length) continue;
    var attr = resourceAttributes(resources[0]);
    var ttml = ttmlTextFromAttr(attr);
    if (!ttml || !ttml.trim()) continue;
    var lrc = convertTtmlToLrc(ttml);
    if (lrc && lrc.trim()) return lrc;
  }
  return "";
}

function getLyrics(trackId) {
  var id = str(trackId).trim();
  if (!id) return { success: false, lyrics: "", source: "Apple Music" };
  var cached = lyricsCache[id];
  if (cached) return cached;

  var sf = storefrontForTrack(id) || storefront();
  var nativeLyrics = "";
  try {
    nativeLyrics = appleNativeLyrics(id, sf);
  } catch (error) {
    debugLog("native lyrics failed: " + errorText(error));
  }
  if (nativeLyrics && nativeLyrics.trim()) {
    var nativeResult = {
      success: true,
      lyrics: nativeLyrics,
      source: "Apple Music"
    };
    lyricsCache[id] = nativeResult;
    trimCache(lyricsCache, LYRICS_CACHE_MAX);
    return nativeResult;
  }

  if (settings.appleThirdPartyLyrics !== false) {
    for (var s = 0; s < APPLE_LYRIC_SOURCES.length; s++) {
      var source = APPLE_LYRIC_SOURCES[s];
      var body;
      try {
        body = curlGet(source.url + "?" + source.query(id), {
          "User-Agent": APPLE_WEB_UA,
          "Accept": "application/json, text/plain, */*"
        });
      } catch (error) {
        debugLog("lyrics source " + source.name + " failed: " + errorText(error));
        continue;
      }
      var ttml = "";
      try {
        ttml = source.extract(body);
      } catch (error) {
        ttml = "";
      }
      if (!ttml || !str(ttml).trim()) continue;
      var lrc = convertTtmlToLrc(ttml);
      if (lrc && str(lrc).trim()) {
        var result = {
          success: true,
          lyrics: lrc,
          source: "Apple Music (" + source.name + ")"
        };
        lyricsCache[id] = result;
        trimCache(lyricsCache, LYRICS_CACHE_MAX);
        return result;
      }
    }
  }
  return { success: false, lyrics: "", source: "Apple Music" };
}

function fetchLyrics(trackId) {
  return getLyrics(trackId);
}

/* -------------------------------------------------------------------------- */
/* Apple URLs / IDs                                                           */
/* -------------------------------------------------------------------------- */

function parseUriParts(value) {
  var match = str(value).match(
    /^(?:([a-zA-Z][a-zA-Z0-9+.-]*):)?\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/
  );
  if (!match) {
    return { scheme: "", host: "", path: "", query: "" };
  }
  return {
    scheme: match[1] || "",
    host: match[2] || "",
    path: match[3] || "",
    query: match[4] || ""
  };
}

function decodeQueryValue(value) {
  try {
    return decodeURIComponent(str(value).replace(/\+/g, " "));
  } catch (e) {
    return str(value);
  }
}

function queryParamFromString(query, name) {
  var raw = str(query);
  if (raw.charAt(0) === "?") raw = raw.slice(1);
  if (!raw) return "";
  var parts = raw.split("&");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    if (!part) continue;
    var index = part.indexOf("=");
    if (index <= 0) continue;
    var key = decodeQueryValue(part.slice(0, index));
    if (key === name) return decodeQueryValue(part.slice(index + 1));
  }
  return "";
}

function isRawAppleId(value, mediaType) {
  var text = str(value);
  if (!text) return false;
  if (text.indexOf("/") >= 0 || text.indexOf("?") >= 0 || text.indexOf("#") >= 0 || text.indexOf("://") >= 0) {
    return false;
  }
  if (mediaType === "playlist") {
    return /^[a-zA-Z0-9._-]+$/.test(text);
  }
  return /^\d+$/.test(text);
}

function extractAppleIdFromPath(path, mediaType) {
  var segments = str(path)
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(function (part) {
      return part.length > 0;
    });
  for (var i = 0; i < segments.length; i++) {
    var segment = segments[i];
    if (segment !== mediaType && segment !== mediaType + "s") continue;
    if (i + 2 < segments.length) return segments[i + 2];
    if (i + 1 < segments.length) return segments[i + 1];
  }
  return "";
}

function extractAppleId(link, mediaType) {
  var value = str(link).trim();
  if (!value) return null;
  if (isRawAppleId(value, mediaType)) return value;

  var uri = parseUriParts(value);
  if (mediaType === "song") {
    var songId = queryParamFromString(uri.query, "i");
    if (songId) return songId;
  }
  if (uri.path) {
    var fromPath = extractAppleIdFromPath(uri.path, mediaType);
    if (fromPath) return fromPath;
  }

  var patterns = [
    new RegExp(mediaType + "/[^/]+/(\\d+)"),
    new RegExp(mediaType + "s?/[^/]+/[^/]+/(\\d+)"),
    /(\d+)$/,
    /[?&]i=(\d+)/
  ];
  if (mediaType === "playlist") {
    patterns.push(/playlists?\/[^/?#]+\/([a-zA-Z0-9._-]+)/);
    patterns.push(/playlists?\/([a-zA-Z0-9._-]+)(?:[?#]|$)/);
  }
  for (var i = 0; i < patterns.length; i++) {
    var match = value.match(patterns[i]);
    if (match && match[1]) return match[1];
  }
  return null;
}

function handleURL(url) {
  var link = str(url).trim();
  if (!link) return { success: false, error: "Empty URL" };
  var uri = parseUriParts(link);
  var songQueryId = queryParamFromString(uri.query, "i");
  if (songQueryId) {
    return {
      success: true,
      type: "track",
      track: getTrack(songQueryId)
    };
  }

  var segments = str(uri.path)
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(function (part) {
      return part.length > 0;
    });
  var detected = "";
  for (var i = 0; i < segments.length; i++) {
    var segment = segments[i].toLowerCase();
    if (segment === "song" || segment === "songs") {
      detected = "song";
      break;
    }
    if (segment === "album" || segment === "albums") {
      detected = "album";
      break;
    }
    if (segment === "playlist" || segment === "playlists") {
      detected = "playlist";
      break;
    }
    if (segment === "artist" || segment === "artists") {
      detected = "artist";
      break;
    }
  }

  if (!detected) {
    if (isRawAppleId(link, "song")) {
      detected = "song";
    } else if (isRawAppleId(link, "playlist")) {
      detected = "playlist";
    }
  }

  if (detected === "song") {
    var songId = extractAppleId(link, "song");
    if (!songId) return { success: false, error: "Unsupported URL: " + link };
    return {
      success: true,
      type: "track",
      track: getTrack(songId)
    };
  }
  if (detected === "album") {
    var albumId = extractAppleId(link, "album");
    if (!albumId) return { success: false, error: "Unsupported URL: " + link };
    return {
      success: true,
      type: "album",
      album: getAlbum(albumId)
    };
  }
  if (detected === "playlist") {
    var playlistId = extractAppleId(link, "playlist");
    if (!playlistId) return { success: false, error: "Unsupported URL: " + link };
    return {
      success: true,
      type: "playlist",
      playlist: getPlaylist(playlistId)
    };
  }
  if (detected === "artist") {
    var artistId = extractAppleId(link, "artist");
    if (!artistId) return { success: false, error: "Unsupported URL: " + link };
    return {
      success: true,
      type: "artist",
      artist: getArtist(artistId)
    };
  }
  return { success: false, error: "Unsupported URL: " + link };
}

/* -------------------------------------------------------------------------- */
/* HLS / streaming                                                            */
/* -------------------------------------------------------------------------- */

function groupForBandwidth(bandwidth) {
  if (bandwidth >= 200000) return "audio-stereo-256";
  if (bandwidth >= 100000) return "audio-stereo-128";
  return "audio-HE-stereo-64";
}

function parseMasterVariants(master) {
  var out = [];
  var regex = /#EXT-X-STREAM-INF:([^\n]*)\r?\n([^\r\n#]+)/g;
  var match;
  while ((match = regex.exec(str(master))) !== null) {
    var attrs = match[1];
    var uri = str(match[2]).trim();
    if (!uri) continue;
    var bandwidthMatch = /BANDWIDTH=(\d+)/.exec(attrs);
    var bandwidth = bandwidthMatch ? Number(bandwidthMatch[1]) : 0;
    if (!isFinite(bandwidth)) bandwidth = 0;
    var audioMatch = /AUDIO="([^"]+)"/.exec(attrs);
    var group = audioMatch ? audioMatch[1] : groupForBandwidth(bandwidth);
    if (AUDIO_GROUPS.indexOf(group) < 0) continue;
    out.push({
      group: group,
      uri: uri,
      bitrateKbps: Math.floor(bandwidth / 1000)
    });
  }
  return out;
}

function widevineKeyUris(mediaPlaylist) {
  var out = [];
  var regex =
    /#EXT-X-KEY:METHOD=SAMPLE-AES,URI="([^"]+)",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/g;
  var match;
  while ((match = regex.exec(str(mediaPlaylist))) !== null) {
    var uri = match[1];
    if (!uri) continue;
    if (out.indexOf(uri) < 0) out.push(uri);
  }
  return out;
}

function widevinePssh(mediaPlaylist) {
  var keys = widevineKeyUris(mediaPlaylist);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i] !== WIDEVINE_DEFAULT_KEY_URI) return keys[i];
  }
  return keys.length ? keys[keys.length - 1] : null;
}

function appleHlsVariant(masterUrl) {
  var master = curlGet(masterUrl, { "User-Agent": APPLE_WEB_UA });
  var variants = parseMasterVariants(master);
  variants.sort(function (a, b) {
    return AUDIO_GROUPS.indexOf(a.group) - AUDIO_GROUPS.indexOf(b.group);
  });
  for (var i = 0; i < variants.length; i++) {
    var variant = variants[i];
    var playlistUrl = resolveUrl(masterUrl, variant.uri);
    var media;
    try {
      media = curlGet(playlistUrl, { "User-Agent": APPLE_WEB_UA });
    } catch (error) {
      if (isAppleRateLimitError(error)) throw error;
      debugLog("media playlist failed: " + errorText(error));
      continue;
    }
    var pssh = widevinePssh(media);
    if (!pssh) continue;
    return {
      playlistUrl: playlistUrl,
      playlistBody: media,
      pssh: pssh,
      bitrateKbps: variant.bitrateKbps,
      group: variant.group
    };
  }
  warnLog("no Widevine PSSH found in Apple HLS variants");
  return null;
}

function cleanAppleLicenseEndpoint(value) {
  var raw = str(value).trim();
  if (!raw) return "";
  if (!/^https:\/\/[a-z0-9.-]+\.apple\.com\//i.test(raw)) return "";
  return raw;
}

function applePlaybackAsset(songId) {
  if (!songId || !mediaUserToken()) return null;
  try {
    var body = mediaApiGet(
      "/v1/play/assets",
      {
        "id": songId,
        "kind": "song",
        "includeLicenseUrls": "true",
        "hlsEncryption": "CBC"
      },
      "x-apple"
    );
    var parsed = parseJsonSafe(body);
    var assets =
      parsed &&
      parsed.results &&
      parsed.results.assets &&
      Array.isArray(parsed.results.assets)
        ? parsed.results.assets
        : [];
    if (!assets.length) {
      infoLog(
        "play/assets returned no assets id=" + songId +
        " token=" + tokenShape(mediaUserToken()) +
        " resultKeys=" +
        (parsed && typeof parsed === "object"
          ? Object.keys(parsed).join(",")
          : "invalid-json")
      );
      return null;
    }
    var first = assets[0];
    if (!first) return null;
    var url = firstText(first.url);
    if (!url) {
      infoLog(
        "play/assets missing url id=" + songId +
        " assetKeys=" + Object.keys(first).join(",")
      );
      return null;
    }
    var keyServer = firstText(
      first.keyServerUrl,
      first.widevineKeyServerUrl,
      first.licenseUrl
    );
    var licenseEndpoint = cleanAppleLicenseEndpoint(keyServer);
    infoLog(
      "play/assets ok id=" + songId +
      " assets=" + assets.length +
      " masterHost=" + urlHostForLog(url) +
      " keyServerHost=" + urlHostForLog(keyServer) +
      " licenseSource=" + (licenseEndpoint ? "asset" : "default")
    );
    return {
      url: url,
      licenseEndpoint: licenseEndpoint
    };
  } catch (error) {
    if (isAppleRateLimitError(error)) throw error;
    infoLog(
      "play/assets failed id=" + songId +
      " token=" + tokenShape(mediaUserToken()) +
      " error=" + errorText(error).slice(0, 200)
    );
    return null;
  }
}

function appleEnhancedHls(songId, sf) {
  try {
    var body = ampGet(
      "/v1/catalog/" + sf + "/songs/" + encodeURIComponent(songId),
      { "extend": "extendedAssetUrls" },
      false
    );
    var resources = parseResourceResponse(body);
    if (!resources.length) return "";
    rememberTrackResource(resources[0], sf);
    return hlsFromAttr(resourceAttributes(resources[0]));
  } catch (error) {
    if (isAppleRateLimitError(error)) throw error;
    debugLog("enhancedHls lookup failed: " + errorText(error));
    return "";
  }
}

function qualityLabelForGroup(group) {
  if (str(group).indexOf("256") >= 0) return "High";
  if (str(group).indexOf("128") >= 0) return "Standard";
  return "Low";
}

function buildDrmStream(
  trackId,
  masterUrl,
  variant,
  mediaToken,
  devToken,
  licenseEndpoint
) {
  var info = trackInfoById[str(trackId)] || {};
  var pssh = variant.pssh;
  var library = false;
  var endpointBase =
    cleanAppleLicenseEndpoint(licenseEndpoint) || LICENSE_ENDPOINT;
  var licenseSeparator = endpointBase.indexOf("?") >= 0 ? "&" : "?";
  var licenseServerUrl =
    endpointBase +
    licenseSeparator +
    "adamId=" +
    encodeParam(String(trackId)) +
    "&pssh=" +
    encodeParam(pssh) +
    "&library=" +
    (library ? "1" : "0");
  var keyRequestProperties = {
    "media-user-token": mediaToken || "",
    "X-Apple-Music-User-Token": mediaToken || "",
    "Authorization": "Bearer " + devToken,
    "Origin": APPLE_HOME,
    "Referer": APPLE_HOME + "/",
    "User-Agent": APPLE_WEB_UA,
    "adamId": String(trackId),
    "library": library ? "1" : "0"
  };
  if (endpointBase !== LICENSE_ENDPOINT) {
    keyRequestProperties["licenseEndpoint"] = endpointBase;
  }
  return {
    success: true,
    url: masterUrl,
    manifest_url: masterUrl,
    hls_url: masterUrl,
    hls_master_url: masterUrl,
    format: "hls",
    mime_type: "audio/mp4",
    stream_type: "HLS",
    drm: true,
    drm_scheme: "widevine",
    drm_uuid: WIDEVINE_UUID,
    license_server_url: licenseServerUrl,
    pssh: pssh,
    key_request_properties: keyRequestProperties,
    headers: { "User-Agent": APPLE_WEB_UA },
    quality: qualityLabelForGroup(variant.group),
    stream_quality: variant.group,
    bitrate: variant.bitrateKbps * 1000,
    title: info.name || "",
    artist: info.artist || "",
    cover_url: info.cover || "",
    duration_ms: info.durationMs || 0,
    client: "apple-music",
    source: EXT_SOURCE
  };
}

function getDownloadUrl(trackId, quality) {
  var id = str(trackId).trim();
  if (!id) {
    return { success: false, error: "Missing track id", error_type: "not_found" };
  }
  // Preview playback is intentionally disabled. quality is kept in the
  // signature for provider API compatibility, but every request must resolve
  // to a full Widevine DRM stream or fail explicitly.

  var mediaToken = mediaUserToken();
  if (!mediaToken) {
    infoLog(
      "stream blocked without valid media token id=" + id +
      " stored=" + tokenShape(str(settings.appleMediaUserToken).trim())
    );
    return {
      success: false,
      error: "Apple Music session is unavailable.",
      error_type: "auth_required"
    };
  }
  var rateRemaining = appleRateLimitRemainingMs();
  if (rateRemaining > 0) {
    infoLog(
      "stream blocked by rate-limit cooldown id=" + id +
      " remainingMs=" + rateRemaining
    );
    return rateLimitedStreamResult(rateRemaining);
  }
  var sf = storefrontForTrack(id) || storefront();
  var tried = {};
  var candidates = [
    {
      name: "play-assets",
      run: function () {
        return applePlaybackAsset(id);
      }
    }
  ];
  candidates.push({
    name: "catalog-track",
    run: function () {
      var info = trackInfoById[id];
      return { url: info && info.hls ? info.hls : "" };
    }
  });
  candidates.push({
    name: "catalog-enhanced",
    run: function () {
      return { url: appleEnhancedHls(id, sf) };
    }
  });

  for (var c = 0; c < candidates.length; c++) {
    var candidate = candidates[c];
    var result = null;
    try {
      result = candidate.run();
    } catch (error) {
      if (isAppleRateLimitError(error)) {
        infoLog(
          "stream candidate " + candidate.name + " rate limited id=" + id +
          " retryAfterMs=" + appleRateLimitRemainingMs()
        );
        return rateLimitedStreamResult(
          error.retryAfterMs > 0
            ? error.retryAfterMs
            : appleRateLimitRemainingMs()
        );
      }
      debugLog(
        "stream candidate " + candidate.name + " failed: " + errorText(error)
      );
      continue;
    }
    var master = result && typeof result === "object"
      ? str(result.url).trim()
      : str(result).trim();
    if (!master || tried[master]) continue;
    tried[master] = true;
    var variant = null;
    try {
      variant = appleHlsVariant(master);
    } catch (error) {
      if (isAppleRateLimitError(error)) {
        infoLog(
          "HLS request rate limited id=" + id +
          " retryAfterMs=" + appleRateLimitRemainingMs()
        );
        return rateLimitedStreamResult(
          error.retryAfterMs > 0
            ? error.retryAfterMs
            : appleRateLimitRemainingMs()
        );
      }
      debugLog("HLS master failed: " + errorText(error));
      continue;
    }
    if (!variant) continue;
    var devToken = "";
    try {
      devToken = resolveDeveloperToken(false).token;
    } catch (error) {
      if (isAppleRateLimitError(error)) {
        infoLog(
          "developer token rate limited id=" + id +
          " retryAfterMs=" + appleRateLimitRemainingMs()
        );
        return rateLimitedStreamResult(
          error.retryAfterMs > 0
            ? error.retryAfterMs
            : appleRateLimitRemainingMs()
        );
      }
      debugLog("developer token unavailable: " + errorText(error));
      continue;
    }
    infoLog(
      "stream resolved id=" + id +
      " source=" + candidate.name +
      " masterHost=" + urlHostForLog(master) +
      " psshLen=" + variant.pssh.length +
      " group=" + variant.group +
      " token=" + tokenShape(mediaToken)
    );
    return buildDrmStream(
      id,
      master,
      variant,
      mediaToken,
      devToken,
      result && typeof result === "object" ? result.licenseEndpoint : ""
    );
  }

  infoLog(
    "full-track stream unavailable id=" + id +
    " storefront=" + sf +
    " token=" + tokenShape(mediaToken)
  );
  return {
    success: false,
    error:
      "Apple Music full track is unavailable in storefront " + sf +
      ". Preview playback is disabled.",
    error_type: "stream_error"
  };
}

function download(a, b, c, d) {
  return {
    success: false,
    error:
      "Apple Music is online streaming only. Offline downloads, decryption, and cached media files are not available.",
    error_type: "online_only",
    drm: true
  };
}

/* -------------------------------------------------------------------------- */
/* Top lists / categories                                                     */
/* -------------------------------------------------------------------------- */

function parseChartId(value) {
  var trimmed = str(value).trim().toLowerCase();
  if (!trimmed) throw new Error("apple toplist id is empty");
  var parts = trimmed.split(":");
  var ref;
  if (parts.length === 1) {
    ref = { feed: "most-played", media: "songs", storefront: parts[0] };
  } else if (parts.length === 2) {
    ref = { feed: "most-played", media: parts[0], storefront: parts[1] };
  } else if (parts.length === 3) {
    ref = { feed: parts[0], media: parts[1], storefront: parts[2] };
  } else {
    throw new Error("invalid apple toplist id: " + value);
  }
  if (
    ref.feed !== "most-played" ||
    ref.media !== "songs" ||
    !/^[a-z]{2}$/.test(ref.storefront)
  ) {
    throw new Error("invalid apple toplist id: " + value);
  }
  return ref;
}

function topLists() {
  var out = [];
  for (var i = 0; i < APPLE_STOREFRONTS.length; i++) {
    var code = APPLE_STOREFRONTS[i][0];
    var name = APPLE_STOREFRONTS[i][1];
    // Use only an already-cached chart cover; never fan out one Apple API
    // call per storefront when the top-list screen opens.
    var cover = "";
    var cachedChart = chartCache["most-played:songs:" + code];
    if (cachedChart && cachedChart.entries && cachedChart.entries.length) {
      var first = cachedChart.entries[0];
      if (first) {
        cover = artworkUrl(artworkRawFromAttr(resourceAttributes(first)), 600);
      }
    }
    out.push({
      id: "most-played:songs:" + code,
      name: name + " Top 100",
      cover: cover,
      cover_url: cover,
      description: "Apple Music · " + name + " 热门歌曲 Top 100",
      updateFrequency: "每日更新",
      trackCount: 100,
      source: EXT_SOURCE,
      link: "https://music.apple.com/" + code + "/new/top-charts",
      storefront: code,
      chart: "most-played",
      media: "songs",
      toplist_type: "chart"
    });
  }
  return out;
}

function topListSongs(id) {
  var ref = parseChartId(id);
  return fetchChartSongs(ref, 100);
}

function hotSongs(limit) {
  var safeLimit = intValue(limit, 100);
  if (safeLimit <= 0 || safeLimit > 100) safeLimit = 100;
  var ref = {
    feed: "most-played",
    media: "songs",
    storefront: storefront()
  };
  return fetchChartSongs(ref, safeLimit);
}

function categories() {
  var out = [];
  for (var i = 0; i < APPLE_CATEGORIES.length; i++) {
    out.push({
      id: APPLE_CATEGORIES[i][0],
      name: APPLE_CATEGORIES[i][1],
      source: EXT_SOURCE
    });
  }
  return out;
}

function collectCategoryPlaylists(node, out, seen, depth, sf) {
  if (!node || typeof node !== "object") return;
  if (depth > 6) return;
  var id = str(node.id);
  if (id && seen[id]) return;
  if (id) seen[id] = true;
  if (node.type === "playlists") {
    var playlist = makePlaylistSummary(node, sf);
    if (playlist) out.push(playlist);
  }
  var rel = node.relationships;
  if (!rel || typeof rel !== "object") return;
  var keys = ["tabs", "children", "contents", "playlists"];
  for (var k = 0; k < keys.length; k++) {
    var list = rel[keys[k]];
    var data = list && Array.isArray(list.data) ? list.data : [];
    for (var i = 0; i < data.length; i++) {
      collectCategoryPlaylists(data[i], out, seen, depth + 1, sf);
    }
  }
}

function categoryPlaylistsFlat(id, page, limit) {
  var safeLimit = intValue(limit, 20);
  if (safeLimit < 1) safeLimit = 1;
  var safePage = intValue(page, 1);
  if (safePage < 1) safePage = 1;
  var offset = (safePage - 1) * safeLimit;
  var result = [];
  var guard = 0;
  while (result.length < safeLimit && guard < 20) {
    var batch = Math.min(safeLimit - result.length, 25);
    var body = ampGet(
      "/v1/catalog/cn/apple-curators/" + encodeURIComponent(id) + "/playlists",
      {
        "limit": String(batch),
        "offset": String(offset),
        "l": "zh-Hans-CN"
      },
      false
    );
    var parsed = parseJsonSafe(body);
    var data = parsed && Array.isArray(parsed.data) ? parsed.data : [];
    for (var i = 0; i < data.length; i++) {
      var playlist = makePlaylistSummary(data[i], "cn");
      if (playlist) result.push(playlist);
    }
    if (data.length < batch) break;
    var next = parsed && parsed.next ? str(parsed.next) : "";
    if (!next) break;
    offset += data.length;
    guard++;
  }
  return result.slice(0, safeLimit);
}

function categoryPlaylists(id, page, limit) {
  var curatorId = str(id).trim();
  if (!curatorId) return [];
  var safeLimit = intValue(limit, 20);
  if (safeLimit < 1) safeLimit = 1;
  var safePage = intValue(page, 1);
  if (safePage < 1) safePage = 1;
  var sf = storefront();

  var body = ampGet(
    "/v1/catalog/" + sf,
    {
      "ids[apple-curators]": curatorId,
      "include": "grouping,playlists",
      "extend[apple-curators]": "playlistCount",
      "include[editorial-elements]": "children,contents,room",
      "platform": "web",
      "l": "zh-Hans-CN"
    },
    false
  );
  var parsed = parseJsonSafe(body);
  var resources = parsed && Array.isArray(parsed.data) ? parsed.data : [];
  var tree = [];
  if (resources.length) {
    tree = getRelationshipData(resources[0], "grouping");
  }
  if (!tree.length) {
    return categoryPlaylistsFlat(curatorId, safePage, safeLimit);
  }
  var collected = [];
  var seen = {};
  for (var i = 0; i < tree.length; i++) {
    collectCategoryPlaylists(tree[i], collected, seen, 0, sf);
  }
  if (!collected.length) {
    return categoryPlaylistsFlat(curatorId, safePage, safeLimit);
  }
  var from = Math.min((safePage - 1) * safeLimit, collected.length);
  return collected.slice(from, from + safeLimit);
}

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                  */
/* -------------------------------------------------------------------------- */

var initializedToken = null;

function initialize(config) {
  settings = config && typeof config === "object" ? config : {};
  var currentToken = mediaUserToken();
  if (initializedToken !== null && initializedToken !== currentToken) {
    accountAttempted = false;
    accountResult = null;
    accountStorefront = "";
    accountActive = null;
  }
  initializedToken = currentToken;
  debugLog("initialized");
  return true;
}

function cleanup() {
  searchCache = {};
  lyricsCache = {};
  trackInfoById = {};
  playlistCache = {};
  albumCache = {};
  artistCache = {};
  debugLog("cleanup");
}

function clearCache() {
  chartCache = {};
  lyricsCache = {};
  trackInfoById = {};
  searchCache = {};
  playlistCache = {};
  albumCache = {};
  artistCache = {};
  developerTokenCache = { token: "", freshUntil: 0 };
  rejectedDeveloperToken = "";
  accountAttempted = false;
  accountResult = null;
  accountStorefront = "";
  accountActive = null;
  return { success: true, message: "Apple Music cache cleared" };
}

function getAccountInfo() {
  return accountInfo();
}

function getAuthorizationDeveloperToken() {
  return resolveDeveloperToken(false).token;
}

function getOwnerSessionForExport() {
  var token = mediaUserToken();
  if (!token) return { success: false, error: "Connect Apple Music first" };
  var payload = { success: true, mediaUserToken: token };
  var developerToken = "";
  try {
    developerToken = resolveDeveloperToken(false).token;
  } catch (error) {
    if (!isAppleRateLimitError(error)) {
      debugLog("developer token export unavailable: " + errorText(error));
    }
  }
  if (developerToken) payload.developerToken = developerToken;
  return payload;
}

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
  getRecommendations: getRecommendations,

  getTrack: getTrack,
  getAlbum: getAlbum,
  getPlaylist: getPlaylist,
  getArtist: getArtist,
  getLyrics: getLyrics,
  fetchLyrics: fetchLyrics,

  topLists: topLists,
  topListSongs: topListSongs,
  hotSongs: hotSongs,
  categories: categories,
  categoryPlaylists: categoryPlaylists,

  handleURL: handleURL,
  checkAvailability: checkAvailability,
  getDownloadUrl: getDownloadUrl,
  download: download,

  accountInfo: accountInfo,
  getAccountInfo: getAccountInfo,
  validateSession: validateSession,
  getAuthorizationDeveloperToken: getAuthorizationDeveloperToken,
  getOwnerSessionForExport: getOwnerSessionForExport,
  syncRateLimitCooldown: syncRateLimitCooldown
});
