// 출처별 가져오기: RSS · 게시판 목록 · YouTube Data API. 본문은 읽지 않고 제목·링크·짧은 앞부분만 만든다.
import { createHash } from 'node:crypto';
import { cleanUrl } from '../../js/lib.js';

const UA = 'Mozilla/5.0 (compatible; DailyReportBot/0.1)';
const LEAD_MAX = 80; // AI에는 70자까지만 보내므로 저장도 이 정도로 줄인다
const YT_PAGES = 8;

async function getText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 300).toString('latin1') + (res.headers.get('content-type') || '');
  return new TextDecoder(/euc-kr|ks_c_5601/i.test(head) ? 'euc-kr' : 'utf-8').decode(buf);
}

// robots.txt의 User-agent: * 규칙. 파일이 없거나 읽을 수 없으면 허용으로 본다.
const robotsCache = new Map();
export function robotsAllows(robotsText, url) {
  const rules = [];
  let agents = [];
  let inRules = false;
  for (const line of robotsText.split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2]];
    if (key === 'user-agent') {
      if (inRules) { agents = []; inRules = false; }
      agents.push(value);
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (agents.includes('*') && value) rules.push({ allow: key === 'allow', value });
    }
  }
  const u = new URL(url);
  const path = u.pathname + u.search;
  const toRegex = (v) => new RegExp(`^${v.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`);
  const hit = rules.filter((r) => toRegex(r.value).test(path)).sort((a, b) => b.value.length - a.value.length || b.allow - a.allow)[0];
  return !hit || hit.allow;
}
async function checkRobots(url) {
  const { origin } = new URL(url);
  if (!robotsCache.has(origin)) robotsCache.set(origin, getText(`${origin}/robots.txt`).catch(() => ''));
  const text = await robotsCache.get(origin);
  if (!/^\s*</.test(text) && !robotsAllows(text, url)) throw new Error('robots.txt 차단');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
  const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
export const plain = (s = '') => decode(decode(s.replace(/<!\[CDATA\[|\]\]>/g, '')).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// 공개 저장소에 기자 이메일·전화번호가 올라가지 않게 지운다
export const scrub = (s) => s
  .replace(/\(?\s*[\w.+-]+@[\w-]+(\.[\w-]+)+\s*\)?/g, ' ')
  .replace(/\(?\b0\d{1,2}[-)\s]\d{3,4}-\d{4}\b\)?/g, ' ')
  .replace(/\s+/g, ' ').trim();

// 날짜만 있는 값은 한국 시간 0시로 본다
const toIso = (s) => {
  const t = Date.parse(/^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T00:00:00+09:00` : s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

function make(source, { url, title, lead = '', date = '', dateOnly = false, kind }) {
  const clean = cleanUrl(url);
  return {
    id: createHash('sha1').update(clean).digest('hex').slice(0, 10),
    url: clean,
    title: plain(title),
    lead: scrub(plain(lead)).slice(0, LEAD_MAX),
    source: source.id,
    kind: kind ?? source.kinds[0],
    publishedAt: date ? toIso(date) : null,
    dateOnly,
  };
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] ?? '';

export function parseRss(source, xml) {
  return (xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || []).map((it) => make(source, {
    url: plain(tag(it, 'link')) || it.match(/<link[^>]*href="([^"]+)"/)?.[1] || '',
    title: tag(it, 'title'),
    lead: tag(it, 'description') || tag(it, 'summary'),
    date: plain(tag(it, 'pubDate') || tag(it, 'published') || tag(it, 'dc:date') || tag(it, 'updated')),
    kind: source.kinds.includes('news') ? 'news' : source.kinds[0],
  })).filter((x) => /^https?:/.test(x.url) && x.title);
}

const stripComments = (h) => h.replace(/<!--[\s\S]*?-->/g, '');
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

export const BOARD_PARSERS = {
  fsc: (source, html) => stripComments(html).split('<div class="subject">').slice(1).map((block) => {
    const a = block.match(/<a href="(\/no010101\/\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) return null;
    return make(source, { url: new URL(a[1], source.url).href, title: a[2].replace(/<(span|i|em)\b[^>]*>[^<]*금일 등록된 게시글[^<]*<\/\1>/g, '').replace(/(\s*\.)*\s*금일 등록된 게시글/g, ''), date: block.match(/<div class="day">\s*(\d{4}-\d\d-\d\d)/)?.[1], dateOnly: true, kind: 'doc' });
  }),
  msit: (source, html) => {
    // 제목은 HTML에, 등록일은 화면 스크립트에 들어 있다 (주석 처리된 값은 제외)
    const dates = new Map();
    const code = html.replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(/'REG_DT'\+'_'?\+?'?(\d+)'\)\.html\('([A-Z][a-z]{2}) (\d{1,2}), (\d{4})'\)/g)) {
      dates.set(m[1], `${m[4]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`);
    }
    return [...stripComments(html).matchAll(/<a href="(\/bbs\/view\.do\?[^"]*nttSeqNo=\d+)"[\s\S]*?id="td_NTT_SJ_(\d+)"[^>]*>([\s\S]*?)<\/p>/g)]
      .map((m) => make(source, { url: new URL(m[1].replace(/&amp;/g, '&'), source.url).href, title: m[3], date: dates.get(m[2]), dateOnly: true, kind: 'doc' }));
  },
  kiri: (source, html) => html.split('class="list_cont">').slice(1).map((block, i) => {
    const before = html.split('class="list_cont">')[i];
    const href = [...before.matchAll(/href="(reportList\.do\?docId=\d+[^"]*)"/g)].pop()?.[1];
    const body = block.split('</a>')[0];
    const title = stripComments(body).match(/<h3>([\s\S]*?)<\/h3>/)?.[1];
    if (!href || !title) return null;
    const id = href.match(/docId=(\d+)/)[1];
    const url = new URL(`reportList.do?docId=${id}&catId=4`, source.url).href;
    return make(source, { url, title, date: body.match(/\d{4}-\d\d-\d\d/)?.[0], dateOnly: true, kind: 'doc' });
  }),
  kdi: (source, html) => stripComments(html).split('<li>').map((block) => {
    const a = block.match(/<a href="\.\/(reportView\?pub_no=\d+)"/);
    const title = block.match(/<strong>([\s\S]*?)<\/strong>/)?.[1];
    if (!a || !title) return null;
    const date = block.split('</li>')[0].match(/(20\d\d)\.(\d\d)\.(\d\d)/);
    return make(source, { url: new URL(a[1], source.url).href, title, date: date ? `${date[1]}-${date[2]}-${date[3]}` : '', dateOnly: true, kind: 'doc' });
  }),
};

// 키는 주소가 아니라 헤더로 보내 로그에 남지 않게 한다
async function youtubeApi(path, params, key) {
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(params)}`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube API ${res.status}: ${body.error?.errors?.[0]?.reason ?? '알 수 없음'}`);
  return body;
}
export async function youtubeChannel(source, key) {
  const body = await youtubeApi('channels', { part: 'snippet,contentDetails', id: source.channelId }, key);
  const ch = body.items?.[0];
  if (!ch) throw new Error('채널을 찾지 못함');
  return { title: ch.snippet.title, uploads: ch.contentDetails.relatedPlaylists.uploads };
}
async function fetchYoutube(source, key) {
  if (!key) throw new Error('YOUTUBE_API_KEY 없음');
  const { uploads } = await youtubeChannel(source, key);
  // 뉴스 채널은 50건이 몇 시간치뿐이라, 24시간 전까지 이어 읽는다 (1쪽 = 1단위, 최대 8쪽)
  const found = [];
  let pageToken = '';
  for (let page = 0; page < YT_PAGES; page++) {
    const body = await youtubeApi('playlistItems', { part: 'snippet', playlistId: uploads, maxResults: '50', ...(pageToken && { pageToken }) }, key);
    found.push(...body.items);
    pageToken = body.nextPageToken;
    const oldest = Date.parse(body.items.at(-1)?.snippet.publishedAt);
    if (!pageToken || oldest < Date.now() - 24 * 36e5) break;
  }
  return found.map(({ snippet: s }) => make(source, { url: `https://www.youtube.com/watch?v=${s.resourceId.videoId}`, title: s.title, lead: s.description, date: s.publishedAt, kind: 'youtube' }));
}

export async function fetchSource(source, env = process.env) {
  let items;
  if (source.method === 'YouTube API') items = await fetchYoutube(source, env.YOUTUBE_API_KEY);
  else {
    await checkRobots(source.url);
    const text = await getText(source.url);
    if (source.method === 'RSS') items = parseRss(source, text);
    else if (source.method === '게시판' && BOARD_PARSERS[source.id]) items = BOARD_PARSERS[source.id](source, text).filter((x) => x && x.title);
    else throw new Error('수집 방법 미구현');
  }
  if (!items.length) throw new Error('항목 0건 (구조 변경 가능성)');
  return items;
}
