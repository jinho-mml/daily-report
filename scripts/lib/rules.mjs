// PRD 5.1 키워드 규칙과 AI 투입 후보 고르기 (AI 토큰 0)
export const AI_CAP = 60;
export const SOURCE_CAP = 15; // 한 출처가 후보를 독차지하지 않게 하는 상한

// 영문으로 시작/끝나는 키워드는 옆에 다른 영문자가 붙으면 일치로 보지 않는다
export function matches(title, word) {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const head = /^[a-z]/i.test(word) ? '(?<![a-z])' : '';
  const tail = /[a-z]$/i.test(word) ? '(?![a-z])' : '';
  return new RegExp(head + esc + tail, 'i').test(title);
}

export function judge(item, group, now = Date.now()) {
  const kw = group.keywords;
  const pass = (group.passSources ?? []).includes(item.source);
  // 보호 단어(예: 중기부, 전환할인) 안에 들어 있는 제외·감점 키워드는 무시한다
  const title = (kw.protect ?? []).reduce((t, w) => t.replaceAll(w, ' '), item.title);
  if (!pass) {
    const blocked = (kw.exclude ?? []).find((w) => matches(title, w));
    if (blocked) return { excluded: blocked };
  }
  const boost = [...(kw.include ?? []), ...group.topics.flatMap((t) => kw.byTopic?.[t] ?? [])];
  // 우선 순위 묶음(예: 생명보험사 > 손해보험사)은 가장 높은 가중치 하나만 더한다
  const tiers = (kw.priority ?? []).map((t) => ({ weight: t.weight, words: t.words.filter((w) => matches(item.title, w)) })).filter((t) => t.words.length);
  const hits = [...new Set([...tiers.flatMap((t) => t.words), ...boost.filter((w) => matches(item.title, w))])];
  const bonus = Math.max(0, ...tiers.map((t) => t.weight));
  const demoted = pass ? [] : (kw.demote ?? []).filter((w) => matches(title, w));
  const ageHours = item.publishedAt ? Math.max(0, (now - Date.parse(item.publishedAt)) / 36e5) : 48;
  const score = bonus + Math.min(hits.length, 3) * 2 - (demoted.length ? 5 : 0) + Math.max(0, 1 - ageHours / 72);
  // 후보 자리를 나누는 묶음: 먼저 적은 묶음의 키워드 → 전용 출처 → 그 밖(other)
  const buckets = group.buckets ?? [];
  const byWord = buckets.find((b) => b.topics.some((t) => hits.some((h) => kw.byTopic?.[t]?.includes(h))) || (b.id === 'insurance' && tiers.length));
  const bucket = (byWord ?? buckets.find((b) => b.sources.includes(item.source)))?.id ?? 'other';
  // 집중 규칙(예: 보험사의 AI 도입 기사): 주제 키워드와 대상 단어가 함께 있으면 그 묶음의 맨 앞에 둔다
  const rule = group.focus;
  let focus = 0;
  if (rule && kw.byTopic?.[rule.topic]?.some((w) => matches(item.title, w))) {
    const target = (rule.ignore ?? []).reduce((t, w) => t.replaceAll(w, ' '), item.title);
    focus = Math.max(0, ...rule.tiers.filter((t) => t.words.some((w) => matches(target, w))).map((t) => t.weight));
  }
  return { pass, hits, demoted, score: score + focus, focus, prio: bonus, bucket: focus ? rule.bucket : bucket };
}

const bigrams = (s) => {
  const t = s.toLowerCase().replace(/\[[^\]]*\]|[^0-9a-z가-힣]/g, '');
  return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
};
const overlap = (x, y) => {
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  return both / (x.size + y.size - both);
};
export const similar = (a, b, threshold = 0.5) => overlap(bigrams(a), bigrams(b)) >= threshold;

// 비슷한 제목을 다룬 출처 수 (여러 곳이 함께 다루면 화제로 본다)
export function countOutlets(items, threshold = 0.35) {
  const sets = items.map((it) => bigrams(it.title));
  return items.map((_, i) => new Set(items.filter((__, j) => i === j || overlap(sets[i], sets[j]) >= threshold).map((x) => x.source)).size);
}

// 직전 발송 이후 자료인지. 날짜만 있는 게시판 자료는 하루 단위로 비교한다.
export function isFresh(item, since) {
  if (item.baseline) return false;
  const at = item.publishedAt ?? item.firstSeen;
  const from = item.dateOnly ? since - 24 * 36e5 : since;
  return Date.parse(at) >= from;
}

export function pick(pool, group, { since, now = Date.now(), cap = AI_CAP, sourceCap = SOURCE_CAP, sent = new Set() }) {
  const mine = pool.filter((it) => group.sources.includes(it.source) && group.kinds.includes(it.kind));
  const fresh = mine.filter((it) => isFresh(it, since) && !sent.has(it.url));
  const excluded = [];
  const ranked = [];
  for (const item of fresh) {
    const result = judge(item, group, now);
    if (result.excluded) excluded.push({ title: item.title, word: result.excluded });
    else ranked.push({ ...item, ...result });
  }
  // 묶음이 있는 그룹은 '그 밖' 자료를 화제성(함께 다룬 출처 수)으로도 평가한다
  if (group.buckets) {
    const outlets = countOutlets(ranked);
    ranked.forEach((item, i) => {
      item.outlets = outlets[i];
      if (item.bucket === 'other') item.score += Math.min(item.outlets - 1, 4) * 2;
    });
  }
  ranked.sort((a, b) => b.focus - a.focus || b.pass - a.pass ||b.score - a.score || String(b.publishedAt).localeCompare(String(a.publishedAt)));
  const chosen = [];
  const perSource = {};
  const perBucket = {};
  const quota = Object.fromEntries((group.buckets ?? []).map((b) => [b.id, b.quota]));
  if (group.buckets) quota.other = Math.max(0, cap - group.buckets.reduce((n, b) => n + b.quota, 0));
  const duplicated = new Set();
  const fill = (limited) => {
    for (const item of ranked) {
      if (chosen.length >= cap) break;
      if (chosen.includes(item) || duplicated.has(item)) continue;
      // 첫 번째는 묶음별 자리만큼, 두 번째는 남은 자리를 '그 밖'이 아닌 묶음으로 채운다
      if (group.buckets && (limited ? (perBucket[item.bucket] ?? 0) >= quota[item.bucket] : item.bucket === 'other')) continue;
      if (!item.pass && (perSource[item.source] ?? 0) >= sourceCap) continue;
      if (chosen.some((c) => similar(c.title, item.title))) { duplicated.add(item); continue; }
      chosen.push(item);
      perSource[item.source] = (perSource[item.source] ?? 0) + 1;
      perBucket[item.bucket] = (perBucket[item.bucket] ?? 0) + 1;
    }
  };
  fill(true);
  if (group.buckets) fill(false);
  return { chosen, excluded, stats: { collected: mine.length, fresh: fresh.length, excluded: excluded.length, duplicates: duplicated.size, aiInput: chosen.length, withKeyword: chosen.filter((c) => c.hits.length).length, ...(group.buckets && { perBucket }), perSource } };
}
