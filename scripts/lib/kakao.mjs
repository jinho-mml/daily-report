// 카카오톡 "나에게 보내기" (텍스트 템플릿, 200자 이내 + 버튼). 토큰은 kakao.token(저장소에 올라가지 않음)에 둔다.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './store.mjs';

export const TOKEN_FILE = path.join(ROOT, 'kakao.token');
export const REDIRECT_URI = 'http://localhost:8080/callback';
const TEXT_MAX = 200;
const PREVIEW = 3;

const form = (obj) => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== undefined && v !== '')).toString();

async function post(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8', ...headers }, body, signal: AbortSignal.timeout(20000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`카카오 응답 ${res.status}: ${json.error_description ?? json.msg ?? json.error ?? '알 수 없음'}`);
  return json;
}

export const loadToken = () => { try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch { return null; } };
const saveToken = (t) => fs.writeFileSync(TOKEN_FILE, `${JSON.stringify(t, null, 1)}\n`);

// 토큰 응답을 저장 형식으로 (새 리프레시 토큰이 없으면 기존 것을 유지)
function remember(prev, res) {
  const now = Date.now();
  const next = {
    access_token: res.access_token,
    expires_at: now + (res.expires_in - 60) * 1000,
    refresh_token: res.refresh_token ?? prev?.refresh_token,
    refresh_expires_at: res.refresh_token ? now + (res.refresh_token_expires_in ?? 5184000) * 1000 : prev?.refresh_expires_at,
  };
  saveToken(next);
  return next;
}

export const authorizeUrl = (env) => `https://kauth.kakao.com/oauth/authorize?${form({ client_id: env.KAKAO_REST_API_KEY, redirect_uri: REDIRECT_URI, response_type: 'code', scope: 'talk_message' })}`;

export async function exchangeCode(code, env) {
  const res = await post('https://kauth.kakao.com/oauth/token', {}, form({ grant_type: 'authorization_code', client_id: env.KAKAO_REST_API_KEY, client_secret: env.KAKAO_CLIENT_SECRET, redirect_uri: REDIRECT_URI, code }));
  return remember(null, res);
}

// 유효한 액세스 토큰을 돌려준다. 만료되었으면 갱신하고, 갱신 때 새 리프레시 토큰이 오면 저장한다.
export async function accessToken(env) {
  const t = loadToken();
  if (!t) throw new Error('토큰이 없습니다. node scripts/kakao.mjs auth 를 먼저 실행하세요.');
  if (t.expires_at > Date.now() + 10 * 60 * 1000) return t.access_token;
  if (t.refresh_expires_at && t.refresh_expires_at < Date.now()) throw new Error('리프레시 토큰이 만료되었습니다. node scripts/kakao.mjs auth 를 다시 실행하세요.');
  const res = await post('https://kauth.kakao.com/oauth/token', {}, form({ grant_type: 'refresh_token', client_id: env.KAKAO_REST_API_KEY, client_secret: env.KAKAO_CLIENT_SECRET, refresh_token: t.refresh_token }));
  return remember(t, res).access_token;
}

// 그룹 한 곳의 알림 글: 첫 줄은 카톡 글 제목과 같고, 아래에 건수, 버튼은 웹의 전체 복사 화면으로 간다
export function messageFor(group, day, categories, siteUrl) {
  const items = day.items.filter((it) => it.groups.includes(group.id));
  if (!items.length) return null;
  const d = new Date(`${day.date}T00:00:00`);
  const title = `${d.getMonth() + 1}. ${d.getDate()}(${'일월화수목금토'[d.getDay()]}) 오늘의 ${group.kakao?.label ?? '뉴스/자료'}`;
  const counts = group.showCategories === false ? `${items.length}건`
    : categories.map((c) => [c.name.replace(/^국내외 /, '').replace(/ 등$/, ''), items.filter((it) => it.category === c.id).length]).filter(([, n]) => n).map(([n, k]) => `${n} ${k}`).join(' · ');
  const url = `${siteUrl.replace(/\/?$/, '/')}#/g/${group.key}/copy/${day.date}`;
  // 위쪽(중요한 순) 제목 3건을 미리 보여 준다. 200자를 넘지 않게 제목을 줄인다.
  const head = `${title}\n${items.length}건${group.showCategories === false ? '' : ` (${counts})`}`;
  const shown = items.slice(0, PREVIEW);
  const room = Math.floor((TEXT_MAX - head.length - 1 - shown.length * 3) / Math.max(shown.length, 1));
  const clip = (s) => (s.length > room ? `${s.slice(0, Math.max(room - 1, 1))}…` : s);
  const lines = shown.map((it) => `· ${clip(previewTitle(it))}`);
  return { group: group.id, text: [head, ...lines].join('\n').slice(0, TEXT_MAX), url };
}

// 카톡 미리보기용 제목: 유튜브의 "/ 채널명" 꼬리와 [속보] 같은 앞머리 기호를 줄이고, 자료는 [자료]를 붙인다
function previewTitle(it) {
  let t = it.title.replace(/^\[[^\]]{0,6}\]\s*/, '').replace(/^[^\w가-힣'"“‘\[]+/, '');
  if (it.kind === 'youtube') t = t.replace(/\s*\/\s*[^/]*$/, '');
  return it.kind === 'doc' ? `[자료] ${t}` : t;
}

export async function sendMemo(msg, env) {
  const token = await accessToken(env);
  const template = { object_type: 'text', text: msg.text, link: { web_url: msg.url, mobile_web_url: msg.url }, button_title: '전체 복사' };
  return post('https://kapi.kakao.com/v2/api/talk/memo/default/send', { authorization: `Bearer ${token}` }, form({ template_object: JSON.stringify(template) }));
}
