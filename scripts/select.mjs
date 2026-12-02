// 규칙 선별: node scripts/select.mjs [--group me] [--hours 24] [--show]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pick } from './lib/rules.mjs';
import { promptText } from './lib/publish.mjs';
import { ROOT, DIR, read, write, loadPool, kstDate } from './lib/store.mjs';
import { isBusinessDay, ymd, parseDate } from '../js/lib.js';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : null; };
const { groups, categories } = read('config/groups.json');
const { holidays } = read('config/holidays.json');

// 직전 영업일 05:00(KST) 이후
function lastCutoff() {
  const d = parseDate(kstDate());
  do d.setDate(d.getDate() - 1); while (!isBusinessDay(d, holidays));
  return Date.parse(`${ymd(d)}T05:00:00+09:00`);
}
const since = arg('hours') ? Date.now() - Number(arg('hours')) * 36e5 : lastCutoff();

// 이미 게시한 주소는 제외 (예시 데이터와 오늘 결과는 제외 대상이 아님)
const dailyDir = path.join(ROOT, 'data', 'daily');
const sent = new Set(fs.readdirSync(dailyDir).map((f) => read(`data/daily/${f}`))
  .filter((d) => !d.sample && d.date !== kstDate()).flatMap((d) => d.items.map((i) => i.url)));

const pool = [...loadPool().values()];
const unique = new Map();
const summary = {};
const limits = {};
for (const group of groups.filter((g) => g.status !== 'archived' && g.sources.length && (!arg('group') || g.id === arg('group')))) {
  const result = pick(pool, group, { since, sent, cap: group.aiCap });
  summary[group.id] = result.stats;
  // AI 선별 단계가 지켜야 하는 최종 결과 조건
  const { target, targetMin, youtubeMax, includes, categoryRules } = group;
  limits[group.id] = { target, targetMin, youtubeMax, includes, categoryRules };
  for (const c of result.chosen) {
    const entry = unique.get(c.url) ?? { id: c.id, url: c.url, title: c.title, lead: c.lead, source: c.source, kind: c.kind, publishedAt: c.publishedAt, groups: [], score: c.score };
    entry.groups.push(group.id);
    if (c.outlets > 1) entry.outlets = c.outlets;
    if (c.focus) entry.focus = c.focus;
    if (c.prio) entry.prio = c.prio;
    if (group.buckets) entry.bucket = c.bucket;
    unique.set(c.url, entry);
  }
  console.log(`\n[${group.name}] 기준 시각 이후 ${new Date(since).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}`);
  console.log(result.stats);
  if (process.argv.includes('--show')) {
    console.log('-- AI 후보');
    result.chosen.forEach((c, i) => console.log(`${i + 1}. (${c.score.toFixed(1)}${c.pass ? ' 통과' : ''}) ${c.source} | ${c.title}${c.hits.length ? ` [+${c.hits}]` : ''}${c.demoted.length ? ` [-${c.demoted}]` : ''}`));
    console.log('-- 제외');
    result.excluded.forEach((x) => console.log(`x [${x.word}] ${x.title}`));
  }
}
const items = [...unique.values()];
const chars = items.reduce((n, i) => n + i.title.length + i.lead.length, 0);
const inputId = createHash('sha1').update(`${kstDate()} ${items.map((i) => i.url).join(' ')}`).digest('hex').slice(0, 10);
const input = { inputId, date: kstDate(), since: new Date(since).toISOString(), categories, limits, summary, items };
write(path.join(DIR, 'ai-input.json'), input);
const text = promptText(input, groups);
fs.writeFileSync(path.join(DIR, 'ai-input.txt'), text);
console.log(`\nAI에 읽힐 파일 data/candidates/ai-input.txt: ${text.length}자`);
console.log(`\nAI 입력 ${items.length}건, 제목+앞부분 ${chars}자 (건당 평균 ${items.length ? Math.round(chars / items.length) : 0}자)`);
