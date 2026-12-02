// AI 선별 결과를 검사하고 그룹 규칙을 적용해 일별 결과를 만든다 (AI 토큰 0)
export const SUMMARY_MAX = 60;

// AI 입력을 한 줄에 한 건인 짧은 글로 바꾼다. 번호 n은 items 순서(1부터).
export function promptText(input, groups) {
  const names = new Map(groups.map((g) => [g.id, g.name]));
  const head = [
    `inputId: ${input.inputId}`,
    `날짜: ${input.date}`,
    '',
    '[카테고리]',
    ...input.categories.map((c) => `${c.id} = ${c.name}: ${c.guide}`),
    ...Object.entries(input.limits).flatMap(([id, l]) => [
      '',
      `[그룹 ${id} = ${names.get(id)}]`,
      `최대 ${l.target}건${l.targetMin ? `, 최소 ${l.targetMin}건` : ''}${l.youtubeMax !== undefined ? `, 유튜브(v) ${l.youtubeMax}건 이내` : ''}`,
      ...(l.onlyCategories ? [`이 그룹은 카테고리 ${l.onlyCategories.join('·')} 자료만 고른다.`] : []),
      ...Object.entries(l.categoryRules ?? {}).map(([c, r]) => `${c}: ${r.max !== undefined ? `${r.max}건 이내. ` : ''}${r.guide}`),
    ]),
    '',
    '[후보] 번호|그룹|종류(n뉴스 v유튜브 d자료)|출처|표시|제목|앞부분',
  ];
  const clean = (s) => String(s ?? '').replace(/[|\r\n]+/g, ' ').trim();
  const rows = input.items.map((it, i) => {
    const flags = [it.focus && '보험AI', it.prio && '관심사', it.outlets > 1 && `${it.outlets}곳`].filter(Boolean).join(',');
    const kind = { news: 'n', youtube: 'v', doc: 'd' }[it.kind] ?? it.kind;
    return [i + 1, it.groups.join(','), kind, it.source, flags, clean(it.title), clean(it.lead).slice(0, 70)].join('|');
  });
  return `${[...head, ...rows].join('\n')}\n`;
}

// AI 결과: { inputId, summaries: { "번호": [카테고리, 한 줄 요약] }, picks: { 그룹id: [번호, ...] } }
export function validate(input, output) {
  const errors = [];
  if (!output || typeof output !== 'object') return ['결과가 JSON 객체가 아님'];
  if (output.inputId !== input.inputId) errors.push('inputId가 다름 (이전 입력으로 만든 결과)');
  const categories = new Set(input.categories.map((c) => c.id));
  for (const [id, list] of Object.entries(output.picks ?? {})) {
    if (!input.limits[id]) { errors.push(`없는 그룹: ${id}`); continue; }
    if (!Array.isArray(list)) { errors.push(`${id}: 번호 배열이 아님`); continue; }
    for (const n of list) {
      const item = input.items[n - 1];
      if (!item) errors.push(`${id}: 없는 번호 ${n}`);
      else if (!item.groups.includes(id)) errors.push(`${id}: ${n}번은 이 그룹의 후보가 아님`);
      else if (!categories.has(output.summaries?.[n]?.[0])) errors.push(`${n}번: 카테고리가 없거나 잘못됨`);
      else if (input.limits[id].onlyCategories && !input.limits[id].onlyCategories.includes(output.summaries[n][0])) errors.push(`${id}: ${n}번은 ${input.limits[id].onlyCategories.join('·')} 카테고리만 고를 수 있음`);
    }
  }
  // 포함 그룹만 있는 그룹은 직접 고른 것이 없어도 된다
  if (!Object.values(output.picks ?? {}).some((l) => l?.length)) errors.push('고른 항목이 없음');
  return errors;
}

// 포함 대상(includes)을 먼저 처리하는 순서
function ordered(groups) {
  const done = new Map();
  const visit = (g, seen) => {
    if (done.has(g.id) || seen.has(g.id)) return;
    seen.add(g.id);
    for (const id of g.includes ?? []) { const next = groups.find((x) => x.id === id); if (next) visit(next, seen); }
    done.set(g.id, g);
  };
  groups.forEach((g) => visit(g, new Set()));
  return [...done.values()];
}

export function build(input, output, groups, sources) {
  const topics = new Map(sources.map((s) => [s.id, s.topics]));
  const chosen = new Map(); // 그룹별 번호 목록
  const warnings = [];
  const category = (n) => output.summaries[n][0];
  for (const group of ordered(groups.filter((g) => g.status !== 'archived'))) {
    const limit = input.limits[group.id] ?? group;
    // 포함 그룹의 결과는 모두 담는다
    const list = [...new Set((group.includes ?? []).flatMap((id) => chosen.get(id) ?? []))];
    const isVideo = (n) => input.items[n - 1].kind === 'youtube';
    for (const n of output.picks?.[group.id] ?? []) {
      if (list.includes(n)) continue;
      if (list.length >= limit.target) break;
      if (limit.onlyCategories && !limit.onlyCategories.includes(category(n))) continue;
      if (isVideo(n) && limit.youtubeMax !== undefined && list.filter(isVideo).length >= limit.youtubeMax) continue;
      const max = limit.categoryRules?.[category(n)]?.max;
      if (max !== undefined && list.filter((m) => category(m) === category(n)).length >= max) continue;
      list.push(n);
    }
    if (list.length > limit.target) warnings.push(`${group.name}: 포함 그룹 결과만으로 최대 ${limit.target}건 초과 (${list.length}건)`);
    if (limit.youtubeMax !== undefined && list.filter(isVideo).length > limit.youtubeMax) warnings.push(`${group.name}: 포함 그룹 때문에 유튜브 상한 초과`);
    if (input.limits[group.id] && limit.targetMin && list.length < limit.targetMin) warnings.push(`${group.name}: 최소 ${limit.targetMin}건 미달 (${list.length}건)`);
    chosen.set(group.id, list);
  }
  // 파일 순서가 곧 표시 순서: 카테고리 → 우선 대상(보험사 AI, 관심 보험사) → AI가 고른 순서
  const rank = new Map();
  Object.values(output.picks ?? {}).forEach((list) => list.forEach((n, i) => rank.set(n, Math.min(i, rank.get(n) ?? Infinity))));
  const order = input.categories.map((c) => c.id);
  const weight = (n) => { const it = input.items[n - 1]; return category(n) === 'ai' ? it.focus ?? 0 : category(n) === 'insurance' ? it.prio ?? 0 : 0; };
  const numbers = [...new Set([...chosen.values()].flat())].sort((a, b) =>
    order.indexOf(category(a)) - order.indexOf(category(b)) || weight(b) - weight(a) || (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
  const items = numbers.map((n) => {
    const it = input.items[n - 1];
    return {
      id: it.id, url: it.url, title: it.title, source: it.source, kind: it.kind, topics: topics.get(it.source) ?? [],
      category: category(n), summary: String(output.summaries[n][1] ?? '').replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX),
      groups: [...chosen].filter(([, list]) => list.includes(n)).map(([id]) => id),
    };
  });
  return { items, warnings };
}

// AI 단계가 실패했을 때: 규칙 점수 순서(입력 순서)로 요약 없이 만든다
export function fallbackOutput(input) {
  const summaries = {};
  const picks = {};
  for (const [id, limit] of Object.entries(input.limits)) {
    const share = { insurance: Math.ceil(limit.target * 0.5), ai: Math.floor(limit.target * 0.3) };
    const used = {};
    picks[id] = [];
    input.items.forEach((it, i) => {
      if (!it.groups.includes(id)) return;
      // 묶음이 없는 그룹은 분류하지 않고 '기타'로 순서대로 담는다
      const cat = limit.onlyCategories?.[0] ?? (!it.bucket ? 'etc' : it.bucket !== 'other' ? it.bucket : it.outlets >= 3 ? 'hot' : null);
      if (!cat || (share[cat] !== undefined && (used[cat] ?? 0) >= share[cat])) return;
      const max = limit.categoryRules?.[cat]?.max;
      if (max !== undefined && (used[cat] ?? 0) >= max) return;
      used[cat] = (used[cat] ?? 0) + 1;
      summaries[i + 1] = [cat, ''];
      picks[id].push(i + 1);
    });
  }
  return { inputId: input.inputId, summaries, picks };
}
