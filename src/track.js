import { DHL_STATUS } from './dhl-statuses.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

export const CARRIER_INFO = {
  asgyl: { name: 'ASGYL', note: 'China tracker' },
  'dhl-nl': { name: 'DHL Benelux', note: 'DHL eCommerce' },
};

const STATUS_LABEL = {
  delivered: 'Delivered',
  out_for_delivery: 'Out for delivery',
  in_transit: 'On the way',
  pending: 'Waiting for first scan',
  attention: 'Needs attention',
  not_found: 'Not found yet',
  needs_postcode: 'Postcode needed',
  blocked: 'Verification needed',
  error: 'Could not check',
};

const STAGE_STATUS = {
  registered: 'pending',
  pending: 'pending',
  accepted: 'in_transit',
  in_transit: 'in_transit',
  customs: 'in_transit',
  ready_for_pickup: 'in_transit',
  out_for_delivery: 'out_for_delivery',
  delivered: 'delivered',
  failed_attempt: 'attention',
  exception: 'attention',
  returned: 'attention',
};

class LookupError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

function clean(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function normalizeNumber(raw) {
  return String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizePostcode(raw) {
  return String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

function statusFromText(text) {
  const value = clean(text);
  if (!value) return null;
  if (/\b(?:not delivered|niet bezorgd|niet afgeleverd|delivery (?:failed|unsuccessful)|we missed you|returned to sender|return to sender|retour afzender|on hold|customs hold|held at customs)\b/i.test(value)) return 'attention';
  if (/\b(?:out for delivery|out for collection|with the courier|with your courier|driver is en route|bezorger is onderweg|wordt vandaag bezorgd|underway for delivery)\b|派送中|正在派送|正在投递/i.test(value)) return 'out_for_delivery';
  if (/(?:^|\b)(?:delivered|signed for|signed by|bezorgd op het bezorgadres|afgeleverd|已签收|已妥投|签收)(?:\b|$)|bezorgd\.|delivered successfully/i.test(value)) return 'delivered';
  if (/\b(?:returned|returning|retour|teruggestuurd|refused)\b/i.test(value)) return 'attention';
  if (/\b(?:label created|shipping label|shipment information received|order data|data received|pre-advised|pre-advice|prealert|zending nog niet|label aangemaakt|aangemeld|waiting for (?:the )?parcel|awaiting (?:the )?parcel)\b/i.test(value)) return 'pending';
  if (/\b(?:arrived|departed|left|in transit|transit|processed|processing|sorted|sorting|shipped|dispatched|received|accepted|collected|transferred|transfer|export|import|customs|clearance|released|onderweg|verwerkt|ontvangen|aangenomen|gesorteerd|转运|运输|发出|到达|清关|已揽收|已发出)\b/i.test(value)) return 'in_transit';
  return null;
}

function parseTime(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return NaN;
  const text = String(value).trim();
  if (!text) return NaN;
  // Some carriers write a wall clock without a zone. Date.parse handles both this and ISO text.
  return Date.parse(text.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2'));
}

function sortNewestFirst(events) {
  return events
    .map((event, index) => ({ event, index, at: parseTime(event.date) }))
    .sort((a, b) => {
      const aOk = Number.isFinite(a.at);
      const bOk = Number.isFinite(b.at);
      if (aOk && bOk && a.at !== b.at) return b.at - a.at;
      return a.index - b.index;
    })
    .map(({ event }) => event);
}

function uniqueEvents(events) {
  const seen = new Set();
  return events.filter((event) => {
    const key = `${event.date}|${event.description}|${event.location || ''}`;
    if (!event.description || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function makeResult(number, carrier, data) {
  const status = data.status || 'in_transit';
  return {
    ok: !['error', 'blocked', 'needs_postcode', 'not_found'].includes(status),
    number,
    carrier,
    carrierName: CARRIER_INFO[carrier]?.name || carrier,
    status,
    statusLabel: STATUS_LABEL[status] || 'Status unknown',
    statusDetail: clean(data.statusDetail, 600) || null,
    message: clean(data.message, 600) || null,
    location: clean(data.location, 200) || null,
    updatedAt: clean(data.updatedAt, 64) || null,
    eta: clean(data.eta, 64) || null,
    events: data.events || [],
    trackingUrl: data.trackingUrl || officialUrl(carrier, number, ''),
    captcha: data.captcha || null,
    asgylSession: data.asgylSession || null,
  };
}

function errorResult(number, carrier, error, postcode = '') {
  const kind = error instanceof LookupError ? error.kind : 'error';
  const statusMap = { not_found: 'not_found', needs_postcode: 'needs_postcode', blocked: 'blocked', error: 'error' };
  const status = statusMap[kind] || 'error';
  return makeResult(number, carrier, {
    status,
    message: clean(error?.message, 600) || 'Something went wrong while checking this parcel.',
    trackingUrl: officialUrl(carrier, number, postcode),
  });
}

export function officialUrl(carrier, number, postcode = '') {
  const n = encodeURIComponent(number);
  switch (carrier) {
    case 'asgyl':
      return `http://www.gdasgyl.com:8082/en/trackIndex.htm?documentCode=${n}`;
    case 'dhl-nl':
      return `https://my.dhlecommerce.nl/home/tracktrace/${n}`;
    default:
      return 'https://www.17track.net/en';
  }
}

async function request(url, options = {}, timeoutMs = 14000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' });
  } catch (error) {
    if (error?.name === 'AbortError') throw new LookupError('error', 'The carrier site took too long to answer. Try again in a moment.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function baseHeaders(extra = {}) {
  return { Accept: 'application/json', 'User-Agent': UA, ...extra };
}

/* ------------------------------------------------------------------ */
/* ASGYL (the China tracking site)                                     */
/* ------------------------------------------------------------------ */

function decodeBody(buffer, contentType) {
  const match = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || '');
  const charset = (match?.[1] || 'utf-8').toLowerCase();
  const label = ['gbk', 'gb2312', 'gb18030', 'x-gbk'].includes(charset) ? 'gbk' : charset;
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

const ASGYL_ORIGIN = 'http://www.gdasgyl.com:8082';
const CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/;
const translationCache = new Map();

function cjkCount(text) {
  return (String(text).match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function rememberTranslation(source, out) {
  if (!out || cjkCount(out) >= cjkCount(source)) return false;
  if (translationCache.size > 600) translationCache.clear();
  translationCache.set(source, out);
  return true;
}

/** Translate a group of lines in one request. Returns one line per input line, or null. */
async function googleTranslateLines(lines) {
  const joined = lines.join('\n');
  const urls = [
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(joined)}`,
    `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=zh-CN&tl=en&q=${encodeURIComponent(joined)}`,
  ];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const url = urls[attempt % urls.length];
    try {
      const response = await request(url, { headers: { Accept: 'application/json', 'User-Agent': UA } }, 9000);
      if (response.status === 429 || response.status === 503) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      if (!response.ok) continue;
      const payload = await response.json().catch(() => null);
      let out = '';
      if (Array.isArray(payload)) {
        if (Array.isArray(payload[0])) out = payload[0].map((row) => (Array.isArray(row) ? row[0] : '')).filter((part) => typeof part === 'string').join('');
        else if (typeof payload[0] === 'string') out = payload.filter((part) => typeof part === 'string').join('');
      }
      if (!out) continue;
      const result = out.split('\n').map((line) => clean(line, 1000));
      if (result.length === lines.length) return result;
    } catch {
      await sleep(250 * (attempt + 1));
    }
  }
  return null;
}

async function myMemoryTranslate(text) {
  if (text.length > 450) return null;
  try {
    const response = await request(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh-CN%7Cen`, {
      headers: { Accept: 'application/json', 'User-Agent': UA },
    }, 9000);
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const out = clean(payload?.responseData?.translatedText, 1000);
    if (!out || /INVALID|QUERY LENGTH|MYMEMORY WARNING/i.test(out)) return null;
    return cjkCount(out) < cjkCount(text) ? out : null;
  } catch {
    return null;
  }
}

/** Translate Chinese tracking texts to English. Non-Chinese texts come back unchanged. */
export async function translateTextsToDutch(values) {
  const list = (Array.isArray(values) ? values : []).map((value) => clean(value, 1000));
  const pending = [...new Set(list.filter((value) => value && CJK_CHAR.test(value) && !translationCache.has(value)))];

  if (pending.length > 0) {
    // One request can carry many lines. This avoids the translator's rate limit.
    const batches = [];
    let current = [];
    let size = 0;
    for (const text of pending) {
      if (current.length > 0 && size + text.length + 1 > 1400) {
        batches.push(current);
        current = [];
        size = 0;
      }
      current.push(text);
      size += text.length + 1;
    }
    if (current.length > 0) batches.push(current);

    let batchIndex = 0;
    async function batchWorker() {
      while (batchIndex < batches.length) {
        const batch = batches[batchIndex];
        batchIndex += 1;
        const lines = await googleTranslateLines(batch);
        if (lines) {
          lines.forEach((line, index) => rememberTranslation(batch[index], line));
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, batches.length) }, batchWorker));

    // Second service for anything the first one did not translate.
    const rest = pending.filter((text) => !translationCache.has(text) && text.length <= 450);
    let restIndex = 0;
    async function restWorker() {
      while (restIndex < rest.length) {
        const text = rest[restIndex];
        restIndex += 1;
        const out = await myMemoryTranslate(text);
        if (out) rememberTranslation(text, out);
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, rest.length) }, restWorker));
  }

  return list.map((value) => (value && CJK_CHAR.test(value) ? (translationCache.get(value) || value) : value));
}

/** Replace Chinese event text with Dutch text. The original list is not changed. */
async function translateEvents(events) {
  const out = events.map((event) => ({ ...event }));
  const texts = [];
  for (const event of out) {
    if (event.description && CJK_CHAR.test(event.description)) texts.push(event.description);
    if (event.location && CJK_CHAR.test(event.location)) texts.push(event.location);
  }
  if (texts.length === 0) return out;
  const translated = await translateTextsToDutch(texts);
  const map = new Map(texts.map((text, index) => [text, translated[index]]));
  for (const event of out) {
    if (event.description && map.has(event.description)) event.description = map.get(event.description);
    if (event.location && map.has(event.location)) event.location = map.get(event.location);
  }
  return out;
}

function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&amp;/gi, '&');
}

function htmlText(fragment) {
  const text = String(fragment)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  return clean(decodeEntities(text), 1000);
}

function readCookiePairs(headers) {
  let lines = [];
  if (typeof headers.getSetCookie === 'function') lines = headers.getSetCookie();
  else {
    const single = headers.get('set-cookie');
    if (single) lines = single.split(/,(?=\s*[A-Za-z0-9_\-]+=)/);
  }
  const pairs = [];
  for (const line of lines) {
    const first = String(line).split(';')[0].trim();
    if (first.includes('=')) pairs.push(first);
  }
  return pairs;
}

function joinCookies(base, pairs = []) {
  const map = new Map();
  for (const part of String(base || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) map.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at > 0) map.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return [...map].map(([name, value]) => `${name}=${value}`).join('; ');
}

/** Read the tracking result page of the ASGYL site (Hualei platform layout). */
function parseAsgylPage(html, number) {
  const starts = [...html.matchAll(/<div[^>]*class=["'][^"']*\bdiv_cont\b[^"']*["'][^>]*>/gi)].map((m) => m.index);
  const waybills = [];
  for (let i = 0; i < starts.length; i += 1) {
    const block = html.slice(starts[i], starts[i + 1] ?? html.length);
    const cells = new Map();
    const difIndex = block.search(/class=["'][^"']*\bdifmeam\b/i);
    const top = difIndex > 0 ? block.slice(0, difIndex) : block;
    const lists = [...top.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)].map((m) => m[1]);
    if (lists.length >= 2) {
      const headers = [...lists[0].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => htmlText(m[1]));
      const values = [...lists[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => htmlText(m[1]));
      headers.forEach((header, index) => { if (header) cells.set(header, values[index] ?? ''); });
    }
    const events = [];
    const body = difIndex >= 0 ? block.slice(difIndex) : block;
    for (const row of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const tds = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => htmlText(m[1]));
      if (tds.length !== 3) continue;
      if (tds[0] || tds[2]) events.push({ date: tds[0], location: tds[1], description: tds[2] });
    }
    waybills.push({ cells, events });
  }
  if (waybills.length === 0) return null;
  const known = waybills.filter((w) => w.events.length > 0 || w.cells.get('跟踪号码') || w.cells.get('目的地'));
  if (known.length === 0) return { unknown: true, events: [], trackNumber: number };
  const keys = ['跟踪号码', '参考号', '渠道转单号'];
  const chosen = known.find((w) => keys.some((key) => normalizeNumber(w.cells.get(key)) === number)) || known[0];
  return {
    unknown: false,
    events: sortNewestFirst(uniqueEvents(chosen.events)),
    trackNumber: normalizeNumber(chosen.cells.get('跟踪号码')) || number,
  };
}

async function asgylJsonLookup(number) {
  let response;
  try {
    response = await request(`${ASGYL_ORIGIN}/selectTrack.htm?documentCode=${encodeURIComponent(number)}`, {
      headers: { Accept: 'application/json, text/plain, */*', 'User-Agent': UA },
    }, 12000);
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const text = decodeBody(await response.arrayBuffer(), response.headers.get('content-type'));
  if (/请完成安全验证|安全验证|验证码|verifyCode/i.test(text)) return null;
  let payload;
  try {
    payload = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const entry = Array.isArray(payload) ? payload[0] : payload;
  const records = Array.isArray(entry?.data) ? entry.data : [];
  if (String(entry?.ack).toLowerCase() !== 'true' || records.length === 0) return null;

  const record = records.find((item) => normalizeNumber(item.trackingNumber) === number) || records[0];
  const details = Array.isArray(record.trackDetails) ? record.trackDetails : [];
  let events = details.map((row) => ({
    date: clean(row.track_date, 64),
    description: clean(row.track_content, 1000),
    location: clean(row.track_location, 200),
  })).filter((event) => event.description || event.date);
  if (events.length === 0 && (record.trackContent || record.trackDate)) {
    events.push({
      date: clean(record.trackDate, 64),
      description: clean(record.trackContent, 1000),
      location: clean(record.trackLocation, 200),
    });
  }
  events = sortNewestFirst(uniqueEvents(events));
  const latest = events[0];
  const stage = statusFromText(latest?.description) || statusFromText(record.businessStatus) || (events.length ? 'in_transit' : 'pending');
  const trackingUrl = `http://www.gdasgyl.com:8082/en/trackIndex.htm?documentCode=${encodeURIComponent(normalizeNumber(record.trackingNumber) || number)}`;
  const shown = await translateEvents(events);
  const shownLatest = shown[0];
  return makeResult(number, 'asgyl', {
    status: STAGE_STATUS[stage] || stage,
    statusDetail: shownLatest?.description || 'ASGYL knows this parcel but has no scans yet.',
    location: shownLatest?.location || null,
    updatedAt: shownLatest?.date || null,
    events: shown,
    trackingUrl,
    message: events.length ? null : 'ASGYL lists this parcel without scans. Try again later.',
  });
}

async function trackAsgyl(number, options = {}) {
  const code = String(options.code || '').replace(/\s+/g, '').toUpperCase().slice(0, 12);
  let session = String(options.session || '').replace(/[\r\n]/g, '').slice(0, 800);

  // Fast path: the site's JSON interface, when it has the rows already.
  const fromJson = await asgylJsonLookup(number);
  if (fromJson) return { ...fromJson, asgylSession: session || null };

  // The tracking page. Some ASGYL pages put a letter check in front of it.
  const form = new URLSearchParams();
  form.set('documentCode', `${number}\r\n`);
  if (code) form.set('verifyCode', code);

  let response;
  let nextSession = session;
  try {
    response = await request(`${ASGYL_ORIGIN}/trackIndex.htm`, {
      method: 'POST',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': UA,
        Origin: ASGYL_ORIGIN,
        Referer: `${ASGYL_ORIGIN}/en/trackIndex.htm`,
        ...(session ? { Cookie: session } : {}),
      },
      body: form.toString(),
    }, 14000);
    nextSession = joinCookies(session, readCookiePairs(response.headers));
  } catch (error) {
    if (error instanceof LookupError) throw error;
    throw new LookupError('error', 'The ASGYL site did not answer. It is sometimes offline. Open the ASGYL link to check it directly.');
  }
  if (!response.ok) {
    throw new LookupError('error', `The ASGYL site answered with an error (${response.status}). Try again later or open the ASGYL link.`);
  }
  const html = decodeBody(await response.arrayBuffer(), response.headers.get('content-type'));

  if (/name=["']verifyCode["']/i.test(html)) {
    // The page asks for the letters in a picture drawn for this session. We fetch the picture and let the user read it.
    const imgMatch = /<img[^>]+src=["']([^"']*imageServlet[^"']*)["']/i.exec(html);
    let imageUrl = `${ASGYL_ORIGIN}/imageServlet.sv?t=${Date.now()}`;
    if (imgMatch) {
      try {
        imageUrl = new URL(decodeEntities(imgMatch[1]), `${ASGYL_ORIGIN}/en/trackIndex.htm`).toString();
      } catch {
        // Keep the default picture address.
      }
    }
    let image = null;
    try {
      const picture = await request(imageUrl, {
        headers: {
          Accept: 'image/*',
          'User-Agent': UA,
          Referer: `${ASGYL_ORIGIN}/en/trackIndex.htm`,
          ...(nextSession ? { Cookie: nextSession } : {}),
        },
      }, 10000);
      const type = (picture.headers.get('content-type') || '').split(';')[0].trim();
      if (picture.ok && /^image\//i.test(type)) {
        const bytes = new Uint8Array(await picture.arrayBuffer());
        if (bytes.length > 0 && bytes.length <= 200000) image = `data:${type};base64,${toBase64(bytes)}`;
      }
    } catch {
      // The message below tells the user the picture did not load.
    }
    if (!image) {
      throw new LookupError('blocked', 'ASGYL wants a security code, but its picture did not load. Open the ASGYL link, or try again in a moment.');
    }
    return makeResult(number, 'asgyl', {
      status: 'blocked',
      statusDetail: code
        ? 'That code did not match the picture. Type the new letters and press Check.'
        : 'ASGYL asks you to type the letters in the picture before it shows the tracking.',
      captcha: { image, session: nextSession || '', number },
      asgylSession: nextSession || null,
      trackingUrl: officialUrl('asgyl', number),
    });
  }

  if (/请完成安全验证|name=["']verifyCode["']|imageServlet|cf-chl-|challenge-platform/i.test(html)) {
    throw new LookupError('blocked', 'ASGYL is asking for a security check that this tool cannot show. Open the ASGYL link and enter the number there.');
  }

  const parsed = parseAsgylPage(html, number);
  if (!parsed) {
    throw new LookupError('error', 'ASGYL sent a page this tool cannot read. Open the ASGYL link to check the parcel directly.');
  }
  if (parsed.unknown) {
    throw new LookupError('not_found', 'ASGYL has no tracking record for this number yet. Check the number, or try again after the parcel is scanned in China.');
  }

  const events = parsed.events;
  const latest = events[0];
  const stage = statusFromText(latest?.description) || (events.length ? 'in_transit' : 'pending');
  const shown = await translateEvents(events);
  const shownLatest = shown[0];
  return makeResult(number, 'asgyl', {
    status: STAGE_STATUS[stage] || stage,
    statusDetail: shownLatest?.description || 'ASGYL knows this parcel but has no scans yet.',
    location: shownLatest?.location || null,
    updatedAt: shownLatest?.date || null,
    events: shown,
    asgylSession: nextSession || null,
    trackingUrl: `http://www.gdasgyl.com:8082/en/trackIndex.htm?documentCode=${encodeURIComponent(parsed.trackNumber || number)}`,
    message: events.length ? null : 'ASGYL lists this parcel without scans. Try again later.',
  });
}

/* ------------------------------------------------------------------ */
/* DHL Benelux (DHL eCommerce Netherlands)                             */
/* ------------------------------------------------------------------ */

const DHL_CATEGORY_STAGE = {
  DATA_RECEIVED: 'registered',
  LEG: 'registered',
  COLLECTION_EXPECTED: 'registered',
  COLLECTED: 'accepted',
  PREPROCESS: 'in_transit',
  UNDERWAY: 'in_transit',
  POSTPROCESS: 'in_transit',
  CUSTOMS: 'in_transit',
  IN_DELIVERY: 'in_transit',
  INTERVENTION: 'in_transit',
  DELIVERED: 'delivered',
  NOT_COLLECTED: 'attention',
  EXCEPTION: 'attention',
  PROBLEM: 'attention',
};

function humanizeCode(code) {
  const words = String(code || '').replace(/[_/-]+/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Tracking update';
}

function dhlEventDetails(code, category) {
  const known = DHL_STATUS[code];
  const stage = known?.[1] || DHL_CATEGORY_STAGE[category] || null;
  const description = known?.[0] || humanizeCode(code);
  const extra = description === humanizeCode(code) ? statusFromText(description) : null;
  return { description, stage: stage || extra };
}

async function trackDhl(number, postcode) {
  const pc = normalizePostcode(postcode).replace(/-/g, '');
  const key = pc ? `${number}+${pc}` : number;
  let response;
  try {
    response = await request(`https://api-gw.dhlparcel.nl/track-trace?key=${encodeURIComponent(key)}`, { headers: baseHeaders() });
  } catch (error) {
    if (error instanceof LookupError) throw error;
    throw new LookupError('error', 'The DHL site did not answer. Try again in a moment.');
  }
  if (response.status === 404) {
    throw new LookupError('not_found', pc
      ? 'DHL Benelux has no parcel for this number and postcode. Check both. If this is a DHL Express parcel, use the DHL site link.'
      : 'DHL Benelux has no parcel for this number yet. Check the number. If this is a DHL Express parcel, use the DHL site link.');
  }
  if (!response.ok) throw new LookupError('error', `DHL answered with an error (${response.status}). Try again later.`);
  const payload = await response.json().catch(() => null);
  if (!Array.isArray(payload)) throw new LookupError('error', 'DHL returned an answer this tool cannot read. Try again later.');
  const shipments = payload.filter((entry) => {
    const codes = [entry?.barcode, ...(Array.isArray(entry?.barcodes) ? entry.barcodes : [])].map(normalizeNumber);
    return codes.includes(number);
  });
  if (shipments.length === 0) {
    throw new LookupError('not_found', 'DHL Benelux has no parcel with this number. If this is a DHL Express parcel, use the DHL site link.');
  }
  const shipment = shipments[0];
  const raw = Array.isArray(shipment.events) ? shipment.events : [];
  const seen = new Set();
  const oldestFirst = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const code = clean(row.status, 100);
    const when = clean(row.timestamp || row.localTimestamp, 64);
    const dedupeKey = `${code}|${when}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const details = dhlEventDetails(code, row.category);
    oldestFirst.push({
      date: clean(row.localTimestamp || row.timestamp, 64),
      description: details.description,
      location: '',
      _stage: details.stage,
    });
  }
  if (oldestFirst.length === 0) {
    throw new LookupError('not_found', 'DHL knows this number but has no scans yet. Try again later.');
  }
  const newestFirst = oldestFirst.slice().reverse();
  const delivered = newestFirst.find((event) => event._stage === 'delivered');
  const latestStaged = newestFirst.find((event) => event._stage);
  const stage = delivered?._stage || latestStaged?._stage || 'in_transit';
  const events = newestFirst.map(({ _stage, ...event }) => event);

  return makeResult(number, 'dhl-nl', {
    status: STAGE_STATUS[stage] || stage,
    statusDetail: events[0].description,
    updatedAt: events[0].date,
    events,
    eta: stage === 'delivered' || stage === 'attention' ? null : clean(shipment.date, 64) || null,
    message: pc && events.length <= 1
      ? 'DHL returned limited public information. Check the DHL link, or add the delivery postcode if the parcel is yours.'
      : null,
  });
}

/* ------------------------------------------------------------------ */
/* Detection and fallback                                              */
/* ------------------------------------------------------------------ */

export function detectCarrier(number) {
  if (/^JVGL[A-Z0-9]{8,30}$/.test(number)) return 'dhl-nl';
  if (/^[A-Z]{2}\d{9}DE$/.test(number)) return 'dhl-nl';
  if (/^3S[A-Z0-9]{6,}$/.test(number)) return 'dhl-nl';
  return 'asgyl';
}

async function attempt(provider, number, carrier, postcode) {
  try {
    return await provider(number, carrier, postcode);
  } catch (error) {
    return { error };
  }
}

/**
 * Track one parcel. Every result has the same shape.
 * carrier: auto | dhl | asgyl
 */
export async function trackOne({ number: rawNumber, carrier: requested = 'auto', postcode = '', code = '', session = '' }) {
  const number = normalizeNumber(rawNumber);
  const mode = String(requested || 'auto').toLowerCase();
  const pc = normalizePostcode(postcode);

  if (!number) return errorResult('', 'asgyl', new LookupError('error', 'Enter a tracking number.'));
  if (number.length < 4 || number.length > 60) {
    const fallbackCarrier = mode === 'dhl' ? 'dhl-nl' : 'asgyl';
    return errorResult(number, fallbackCarrier, new LookupError('error', 'That does not look like a tracking number. Check it and try again.'));
  }

  let carrier;
  if (mode === 'auto') carrier = detectCarrier(number);
  else if (mode === 'dhl') carrier = 'dhl-nl';
  else if (mode === 'asgyl') carrier = 'asgyl';
  else return errorResult(number, 'asgyl', new LookupError('error', 'Choose a carrier from the list.'));

  if (carrier === 'asgyl') {
    const first = await attempt((n, c) => trackAsgyl(n, { code, session }), number, 'asgyl', pc);
    return first.error ? errorResult(number, 'asgyl', first.error, pc) : first;
  }

  // DHL Benelux. A parcel from China often has only a pre-notification at DHL at first.
  // In auto mode, ask the Chinese tracker then, because it can show the scans in China.
  const first = await attempt((n, c, p) => trackDhl(n, p), number, 'dhl-nl', pc);
  const unscanned = !first.error && first.status === 'pending';
  const missing = Boolean(first.error) && first.error.kind === 'not_found';
  if (mode === 'auto' && (unscanned || missing)) {
    const china = await attempt((n, c) => trackAsgyl(n, { code, session }), number, 'asgyl', pc);
    if (!china.error) return china;
  }
  if (!first.error) return first;
  return errorResult(number, 'dhl-nl', first.error, pc);
  }
