// 수집·누적: node scripts/collect.mjs  (--youtube-test: API 키와 채널만 확인)
import fs from 'node:fs';
import path from 'node:path';
import { fetchSource, youtubeChannel } from './lib/sources.mjs';
import { DIR, read, writeCompact, kstDate, dayFiles, loadPool, loadEnv } from './lib/store.mjs';

const KEEP_DAYS = 7;
loadEnv();
const { sources } = read('config/sources.json');

if (process.argv.includes('--youtube-test')) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) { console.log('YOUTUBE_API_KEY가 없습니다. .env 파일을 확인하세요.'); process.exit(1); }
  for (const s of sources.filter((x) => x.method === 'YouTube API')) {
    try { console.log(`정상  ${s.name} → 채널명: ${(await youtubeChannel(s, key)).title}`); }
    catch (e) { console.log(`실패  ${s.name}: ${e.message}`); process.exitCode = 1; }
  }
} else {
  const { groups } = read('config/groups.json');
  const wanted = new Set(groups.filter((g) => g.status !== 'archived').flatMap((g) => g.sources));
  const now = new Date().toISOString();
  const today = path.join(DIR, `${kstDate()}.json`);
  const day = fs.existsSync(today) ? JSON.parse(fs.readFileSync(today, 'utf8')) : { date: kstDate(), runs: [], items: [] };
  const known = loadPool();
  const seenSources = new Set([...known.values()].map((x) => x.source));
  const log = {};
  await Promise.all(sources.filter((s) => wanted.has(s.id)).map(async (s) => {
    try {
      const items = await fetchSource(s);
      let added = 0;
      for (const item of items) {
        if (known.has(item.url)) continue;
        // 날짜가 없는 목록은 처음 읽을 때 이미 있던 글을 새 글로 보지 않는다
        const entry = { ...item, firstSeen: now, ...(!item.publishedAt && !seenSources.has(s.id) && { baseline: true }) };
        known.set(item.url, entry);
        day.items.push(entry);
        added++;
      }
      log[s.id] = { ok: true, fetched: items.length, added };
    } catch (e) {
      log[s.id] = { ok: false, error: e.cause?.code ?? e.message };
    }
  }));
  day.runs.push({ at: now, sources: log });
  writeCompact(today, day);
  const cutoff = kstDate(new Date(Date.now() - KEEP_DAYS * 864e5));
  for (const f of dayFiles()) if (f.slice(0, 10) < cutoff) fs.unlinkSync(path.join(DIR, f));
  console.table(log);
  if (Object.values(log).every((r) => !r.ok)) process.exitCode = 1;
}
