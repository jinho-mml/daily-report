// 일별 결과 게시: node scripts/publish.mjs [--fallback] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { validate, build, fallbackOutput } from './lib/publish.mjs';
import { ROOT, DIR, read, write, kstDate } from './lib/store.mjs';
import { isBusinessDay, parseDate } from '../js/lib.js';

const flag = (name) => process.argv.includes(`--${name}`);
const fail = (message) => { console.error(message); process.exit(1); };

const today = kstDate();
const { holidays } = read('config/holidays.json');
if (!isBusinessDay(parseDate(today), holidays) && !flag('force')) { console.log('영업일이 아니어서 게시하지 않습니다.'); process.exit(0); }

const input = read('data/candidates/ai-input.json');
if (input.date !== today) fail(`ai-input.json이 ${input.date} 자료입니다. 먼저 node scripts/select.mjs 를 실행하세요.`);

const file = path.join(ROOT, 'data', 'daily', `${today}.json`);
let output;
if (flag('fallback')) {
  // 정상 AI 결과를 대체 결과로 덮어쓰지 않는다
  if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).mode === 'ai' && !flag('force')) { console.log('오늘 AI 결과가 이미 있어 그대로 둡니다.'); process.exit(0); }
  output = fallbackOutput(input);
} else {
  try { output = read('data/candidates/ai-output.json'); } catch (e) { fail(`ai-output.json을 읽지 못했습니다: ${e.message}`); }
  const errors = validate(input, output);
  if (errors.length) fail(`AI 결과 오류:\n- ${errors.slice(0, 20).join('\n- ')}`);
}

const { groups } = read('config/groups.json');
const { sources } = read('config/sources.json');
const { items, warnings } = build(input, output, groups, sources);
if (!items.length) fail('게시할 항목이 없습니다.');
const stats = Object.values(input.summary);
write(file, {
  date: today,
  mode: flag('fallback') ? 'fallback' : 'ai',
  items,
  metrics: { collected: stats.reduce((n, s) => n + s.collected, 0), aiInput: input.items.length, selected: items.length, tokensIn: null, tokensOut: null },
});
const index = read('data/index.json');
write(path.join(ROOT, 'data', 'index.json'), { dates: [...new Set([...index.dates, today])].sort() });

console.log(`게시: data/daily/${today}.json (${items.length}건, ${flag('fallback') ? '대체 결과' : 'AI 선별'})`);
for (const g of groups) {
  const mine = items.filter((it) => it.groups.includes(g.id));
  if (!mine.length) continue;
  const per = input.categories.map((c) => `${c.name} ${mine.filter((it) => it.category === c.id).length}`).join(' · ');
  console.log(`[${g.name}] ${mine.length}건: ${per} (유튜브 ${mine.filter((it) => it.kind === 'youtube').length})`);
}
warnings.forEach((w) => console.log(`주의: ${w}`));
