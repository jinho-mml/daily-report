// 공용 도구: 데이터 읽기, 임시 저장, 영업일 판정, 카톡 붙여넣기 글 만들기

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');

export async function getJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path} 읽기 실패 (${res.status})`);
  return res.json();
}

// 관리 화면에서 고친 내용은 이 브라우저에만 임시 저장 (GitHub 저장 연동 전)
export const draft = {
  get(key) { try { return JSON.parse(localStorage.getItem(`draft:${key}`)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`draft:${key}`, JSON.stringify(value)); return true; } catch { return false; } },
  clear(key) { try { localStorage.removeItem(`draft:${key}`); } catch { /* 저장소 사용 불가 */ } },
};

export function download(name, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const dateLabel = (s) => { const d = parseDate(s); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`; };

export const isBusinessDay = (date, holidays) => date.getDay() !== 0 && date.getDay() !== 6 && !holidays.some((h) => h.date === ymd(date));

export function nextBusinessDay(from, holidays) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);
  while (!isBusinessDay(d, holidays)) d.setDate(d.getDate() + 1);
  return d;
}

// 추적용 파라미터 제거
export function cleanUrl(url) {
  try {
    const u = new URL(url);
    [...u.searchParams.keys()].filter((k) => /^(utm_|fbclid$|gclid$)/i.test(k)).forEach((k) => u.searchParams.delete(k));
    return u.toString();
  } catch { return url; }
}

// 정해진 카테고리 순서로 묶는다. 빈 카테고리는 빼고, 분류가 없거나 모르는 값은 마지막(기타)에 넣는다.
export function byCategory(categories, items) {
  const last = categories.at(-1)?.id;
  const known = new Set(categories.map((c) => c.id));
  return categories
    .map((c) => ({ ...c, items: items.filter((it) => (known.has(it.category) ? it.category : last) === c.id) }))
    .filter((c) => c.items.length);
}

// 그룹이 보는 자료와 카테고리. 전용 카테고리가 있으면 그 분류를 쓰고, 옛 결과는 공통 분류로 보여 준다.
export function viewOf(config, group, day) {
  const ids = [group.id, ...(group.legacy ?? [])];
  const items = day.items.filter((it) => it.groups.some((g) => ids.includes(g))).map((it) => ({ ...it, category: it.groupCats?.[group.id] ?? it.category }));
  const own = group.categories ?? config.groups.flatMap((g) => g.categories ?? []);
  const common = config.categories;
  const categories = group.categories ? [...own, ...common] : [...common.slice(0, -1), ...own, ...common.slice(-1)];
  return { items, categories };
}

// 카톡에 붙일 주소: 추적 파라미터를 지우고, 유튜브는 짧은 주소(youtu.be)로 바꾼다
export function shortUrl(url) {
  const clean = cleanUrl(url);
  try {
    const u = new URL(clean);
    const id = u.hostname.replace(/^www\.|^m\./, '') === 'youtube.com' && u.pathname === '/watch' && u.searchParams.get('v');
    if (id && [...u.searchParams.keys()].length === 1) return `https://youtu.be/${id}`;
  } catch { /* 그대로 둔다 */ }
  return clean;
}

// 뉴스가 아닌 자료(보고서·보도자료 등)는 제목 앞에 [자료]를 붙인다
export const titleOf = (it) => (it.kind === 'doc' && !it.title.startsWith('[자료]') ? `[자료] ${it.title}` : it.title);

// 카톡 첫 줄 날짜: "12. 2(수)"
const kakaoDate = (s) => dateLabel(s).replace('/', '. ');

export function kakaoText(group, date, items, categories) {
  let n = 0;
  const line = (it) => `${++n}. ${titleOf(it)}\n${shortUrl(it.url)}`;
  // 가족처럼 카테고리를 보이지 않는 그룹은 제목 없이 번호만 이어서 쓴다
  const body = group.showCategories === false
    ? byCategory(categories, items).flatMap((c) => c.items).map(line).join('\n\n')
    : byCategory(categories, items).map((c) => `■ ${c.name}\n\n${c.items.map(line).join('\n\n')}`).join('\n\n\n');
  return `${kakaoDate(date)} 오늘의 ${group.kakao?.label ?? '뉴스/자료'}\n\n${body}`;
}
