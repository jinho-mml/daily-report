import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches, judge, similar, pick } from './lib/rules.mjs';
import { kakaoText } from '../js/lib.js';
import { scrub } from './lib/sources.mjs';
import { validate, build, fallbackOutput, promptText } from './lib/publish.mjs';

const pubInput = {
  inputId: 'abc', date: '2026-11-30',
  categories: [{ id: 'insurance', name: '보험업계', guide: '' }, { id: 'ai', name: 'AI', guide: '' }, { id: 'hot', name: '핫이슈', guide: '' }, { id: 'etc', name: '기타', guide: '' }],
  limits: { work: { target: 2 }, me: { target: 4, youtubeMax: 1, includes: ['work'], categoryRules: { hot: { max: 1, guide: '' } } } },
  items: [
    { groups: ['work'], kind: 'news' }, { groups: ['me'], kind: 'youtube' }, { groups: ['me'], kind: 'youtube' },
    { groups: ['me'], kind: 'news' }, { groups: ['me'], kind: 'news' }, { groups: ['me'], kind: 'news', prio: 6 }, { groups: ['me'], kind: 'news' },
  ].map((x, i) => ({ id: `i${i + 1}`, url: `u${i + 1}`, title: `t|${i + 1}`, lead: '', source: 's', ...x })),
};
const pubGroups = [{ id: 'me', name: '나', includes: ['work'], target: 4 }, { id: 'work', name: '회사', target: 2 }];
const pubOutput = { inputId: 'abc', summaries: { 1: ['insurance', '가'.repeat(80)], 2: ['ai', ''], 3: ['ai', ''], 4: ['hot', ''], 5: ['hot', ''], 6: ['insurance', ''], 7: ['etc', ''] }, picks: { work: [1], me: [2, 3, 4, 5, 6, 7] } };

test('수집 글에서 기자 이메일·전화번호를 지운다', () => {
  assert.equal(scrub('실시간 : 홍길동 (abc.d@example.com) ※ 제보 02-123-4567 주세요'), '실시간 : 홍길동 ※ 제보 주세요');
  assert.equal(scrub('보험료 3.5% 인상, 1588-1234 문의'), '보험료 3.5% 인상, 1588-1234 문의');
});

test('게시: 포함 그룹 합집합, 유튜브·카테고리·건수 상한, 표시 순서, 요약 길이', () => {
  assert.deepEqual(validate(pubInput, pubOutput), []);
  const { items } = build(pubInput, pubOutput, pubGroups, [{ id: 's', topics: ['ai'] }]);
  assert.deepEqual(items.filter((i) => i.groups.includes('me')).map((i) => i.id), ['i6', 'i1', 'i2', 'i4']);
  assert.deepEqual(items.find((i) => i.id === 'i1').groups, ['work', 'me']);
  assert.equal(items.find((i) => i.id === 'i1').summary.length, 60);
});

test('게시: 이전 입력·없는 번호·남의 후보를 거절', () => {
  const errors = validate(pubInput, { inputId: 'old', summaries: { 2: ['ai', ''] }, picks: { work: [2, 99] } });
  assert.equal(errors.length, 3);
});

test('대체 결과는 그대로 게시할 수 있고, 입력 글에는 구분자가 섞이지 않는다', () => {
  const input = { ...pubInput, items: pubInput.items.map((it) => ({ ...it, bucket: 'insurance' })) };
  assert.deepEqual(validate(input, fallbackOutput(input)), []);
  assert.match(promptText(input, pubGroups), /^1\|work\|n\|s\|\|t 1\|$/m);
});

const insGroup = {
  sources: ['x'], kinds: ['news'], topics: ['insurance', 'ai'],
  keywords: { priority: [{ name: '생보', weight: 6, words: ['삼성생명'] }, { name: '손보', weight: 4, words: ['DB손보'] }], byTopic: { insurance: ['보험'], ai: ['AI'] } },
  buckets: [{ id: 'insurance', quota: 2, topics: ['insurance'], sources: [] }, { id: 'ai', quota: 1, topics: ['ai'], sources: [] }],
};

test('보험사의 AI 기사는 AI 묶음 맨 앞에, 생명보험 > 손해보험 순', () => {
  const buckets = insGroup.buckets.map((b) => ({ ...b, quota: 3 }));
  const group = { ...insGroup, buckets, focus:{ bucket: 'ai', topic: 'ai', ignore: ['건강보험'], tiers: [{ weight: 20, words: ['삼성생명', '생보'] }, { weight: 12, words: ['DB손보', '손보'] }, { weight: 6, words: ['보험'] }] } };
  const titles = ['AI 반도체 투자 확대', 'DB손보, AI 심사 도입', '삼성생명, AI 상담 도입', '건강보험 AI 분석', '삼성생명 새 대표 선임'];
  const pool = titles.map((title, i) => ({ url: `u${i}`, title, source: 'x', kind: 'news', publishedAt: '2026-11-29T23:00:00Z' }));
  const { chosen } = pick(pool, { ...group, passSources: [] }, { since: 0, now: Date.parse('2026-11-30T00:00:00Z'), cap: 10 });
  assert.deepEqual(chosen.slice(0, 2).map((c) => [c.title, c.bucket]), [['삼성생명, AI 상담 도입', 'ai'], ['DB손보, AI 심사 도입', 'ai']]);
  assert.equal(judge(pool[3], group).focus, 0);
  assert.equal(judge(pool[4], group).bucket, 'insurance');
});

test('생명보험사가 손해보험사보다 먼저이고, 묶음별 자리를 지킨다', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const titles = ['DB손보 신상품 출시', '삼성생명 새 대표 선임', '보험 제도 개편안 발표', 'AI 반도체 투자 확대', '지역 축제 성황리 개막', '프로야구 우승팀 확정'];
  const pool = titles.map((title, i) => ({ url: `u${i}`, title, source: 'x', kind: 'news', publishedAt: '2026-11-29T23:00:00Z' }));
  const { chosen, stats } = pick(pool, insGroup, { since: 0, now, cap: 4 });
  assert.deepEqual(stats.perBucket, { insurance: 2, ai: 1, other: 1 });
  const ins = chosen.filter((c) => c.bucket === 'insurance').map((c) => c.title);
  assert.deepEqual(ins, ['삼성생명 새 대표 선임', 'DB손보 신상품 출시']);
});

test('카톡 글: 카테고리 순서, 빈 카테고리 생략, 분류 없으면 기타, 번호 이어쓰기', () => {
  const cats = [{ id: 'insurance', name: '보험업계' }, { id: 'ai', name: 'AI' }, { id: 'hot', name: '핫이슈' }, { id: 'etc', name: '기타' }];
  const text = kakaoText({ name: '나' }, '2026-11-30', [
    { title: '분류 없음', url: 'https://a.kr/3' },
    { title: 'AI 글', url: 'https://a.kr/2', category: 'ai' },
    { title: '보험 글', url: 'https://a.kr/1?utm_source=x', category: 'insurance' },
  ], cats);
  assert.equal(text, '11. 30(월) 오늘의 뉴스/자료\n\n■ 보험업계\n\n1. 보험 글\nhttps://a.kr/1\n\n\n■ AI\n\n2. AI 글\nhttps://a.kr/2\n\n\n■ 기타\n\n3. 분류 없음\nhttps://a.kr/3');
});
test('카톡 글: 가족은 카테고리 표시 없이 "뉴스"만 쓴다', () => {
  const cats = [{ id: 'econsoc', name: '국내외 경제/사회 등' }];
  const text = kakaoText({ name: '가족', showCategories: false, kakao: { label: '뉴스' } }, '2026-12-02', [
    { title: 'A', url: 'https://a.kr/1', category: 'econsoc' }, { title: 'B', url: 'https://a.kr/2', category: 'econsoc' }], cats);
  assert.equal(text, '12. 2(수) 오늘의 뉴스\n\n1. A\nhttps://a.kr/1\n\n2. B\nhttps://a.kr/2');
});

test('게시: 한 카테고리만 받는 그룹은 다른 카테고리를 거절·제외', () => {
  const input = { ...pubInput, limits: { ...pubInput.limits, work: { target: 3, onlyCategories: ['hot'] } } };
  const out = { inputId: 'abc', summaries: { 1: ['hot', ''], 4: ['ai', ''] }, picks: { work: [1, 4] } };
  assert.equal(validate(input, out).length, 1);
  assert.deepEqual(build(input, { ...out, picks: { work: [1] } }, [{ id: 'work', name: '회사', target: 3 }], []).items.map((i) => i.id), ['i1']);
});

test('카톡 글: 자료는 [자료] 표시, 유튜브 주소는 짧게', () => {
  const text = kakaoText({ name: '나' }, '2026-11-30', [
    { title: '보고서', url: 'https://a.kr/r?id=1', kind: 'doc', category: 'ai' },
    { title: '[자료] 이미 붙음', url: 'https://a.kr/r?id=2', kind: 'doc', category: 'ai' },
    { title: '영상', url: 'https://www.youtube.com/watch?v=abc123', kind: 'youtube', category: 'ai' },
    { title: '재생목록 영상', url: 'https://www.youtube.com/watch?v=abc123&list=PL1', kind: 'youtube', category: 'ai' },
  ], [{ id: 'ai', name: 'AI' }]);
  assert.match(text, /1\. \[자료\] 보고서\nhttps:\/\/a\.kr\/r\?id=1/);
  assert.match(text, /2\. \[자료\] 이미 붙음\n/);
  assert.match(text, /3\. 영상\nhttps:\/\/youtu\.be\/abc123\n/);
  assert.match(text, /4\. 재생목록 영상\nhttps:\/\/www\.youtube\.com\/watch\?v=abc123&list=PL1$/);
});
import { robotsAllows, parseRss, BOARD_PARSERS } from './lib/sources.mjs';

const group = { sources: ['a', 'official'], kinds: ['news'], topics: ['ai'], passSources: ['official'], keywords: { include: [], exclude: ['특징주'], byTopic: { ai: ['AX', 'LLM'], economy: ['환율'] }, demote: ['MOU'] } };
const now = Date.parse('2026-11-30T05:00:00+09:00');
const item = (title, source = 'a', url = title) => ({ title, source, url, kind: 'news', publishedAt: '2026-11-29T20:00:00Z', firstSeen: '2026-11-29T20:00:00Z' });

test('영문 키워드는 단어 경계로 비교', () => {
  assert.ok(matches('보험사 AX 가속', 'AX'));
  assert.ok(matches('국산LLM 공개', 'LLM'));
  assert.ok(!matches('TAX 개편', 'AX'));
  assert.ok(matches('[부고] 홍길동', '[부고]'));
});
test('통과 출처는 제외 키워드를 적용하지 않음', () => {
  assert.equal(judge(item('특징주 점검'), group, now).excluded, '특징주');
  assert.equal(judge(item('특징주 점검', 'official'), group, now).pass, true);
});
test('선택한 주제의 우선 키워드만 반영, 감점 적용', () => {
  assert.deepEqual(judge(item('환율 급등'), group, now).hits, []);
  assert.ok(judge(item('AX 추진'), group, now).score > judge(item('AX MOU'), group, now).score);
});
test('보호 단어와 첫 수집 목록', () => {
  const g = { ...group, keywords: { ...group.keywords, exclude: ['기부'], protect: ['중기부'] } };
  assert.equal(judge(item('중기부 TF 구성'), g, now).excluded, undefined);
  assert.equal(judge(item('중기부에 20억 기부'), g, now).excluded, '기부');
  assert.equal(pick([{ ...item('옛 보고서'), publishedAt: null, baseline: true }], g, { since: 0, now }).chosen.length, 0);
});
test('게시판 파싱: 금융위', () => {
  const html = '<div class="subject"><a href="/no010101/1?x=" title="제목">제목</a></div><div class="day">2026-11-27</div>';
  const [r] = BOARD_PARSERS.fsc({ id: 'fsc', url: 'https://www.fsc.go.kr/no010101', kinds: ['news'] }, html);
  assert.equal(r.url, 'https://www.fsc.go.kr/no010101/1');
  assert.equal(r.publishedAt, '2026-11-26T15:00:00.000Z');
});
test('비슷한 제목은 중복', () => {
  assert.ok(similar('한은, 기준금리 동결 결정', '한은 기준금리 동결 결정…'));
  assert.ok(!similar('한은 기준금리 동결', '과기정통부 AI 정책 발표'));
});
test('상한과 기간', () => {
  const pool = [item('가나다라 마바사', 'a', '1'), item('아자차카 타파하', 'official', '2'), { ...item('오래된 기사 제목', 'a', '3'), publishedAt: '2026-11-01T00:00:00Z' }];
  const r = pick(pool, group, { since: now - 36e5 * 24, now, cap: 1 });
  assert.deepEqual(r.chosen.map((c) => c.url), ['2']);
  assert.equal(r.stats.fresh, 2);
});
test('robots 규칙', () => {
  const txt = 'User-agent: *\nDisallow: /feeds/videos.xml\nAllow: /';
  assert.ok(!robotsAllows(txt, 'https://x.test/feeds/videos.xml?c=1'));
  assert.ok(robotsAllows(txt, 'https://x.test/rss'));
});
test('RSS 파싱: CDATA·엔티티·추적 파라미터', () => {
  const xml = '<rss><item><title><![CDATA[A &amp; B]]></title><link>https://x.test/1?utm_source=a&amp;id=2</link><pubDate>Mon, 30 Nov 2026 01:00:00 +0900</pubDate></item></rss>';
  const [r] = parseRss({ id: 's', kinds: ['news'] }, xml);
  assert.equal(r.title, 'A & B');
  assert.equal(r.url, 'https://x.test/1?id=2');
});
