// 카카오톡 나에게 보내기
//   node scripts/kakao.mjs auth                 최초 1회: 브라우저에서 로그인·동의하면 토큰을 kakao.token에 저장
//   node scripts/kakao.mjs send [--dry] [--wait] [--date YYYY-MM-DD] [--again]
//        --dry   보내지 않고 글만 보여 줌   --wait  웹에 오늘 결과가 올라올 때까지 기다린 뒤 보냄
//        --again 이미 보낸 그룹도 다시 보냄
//   node scripts/kakao.mjs test                 시험 글 1건을 보내 연결을 확인
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { read, kstDate, loadEnv, DIR } from './lib/store.mjs';
import { authorizeUrl, exchangeCode, loadToken, messageFor, sendMemo, REDIRECT_URI } from './lib/kakao.mjs';

loadEnv();
// 같은 이름의 윈도우 환경변수가 있어도 이 프로젝트의 .env 값을 우선한다
const env = { ...process.env };
try {
  for (const line of fs.readFileSync(path.join(DIR, '..', '..', '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(KAKAO_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* .env 없음 */ }
if (!fs.existsSync(path.join(DIR, '..', '..', '.env')) || !/^\s*KAKAO_REST_API_KEY\s*=\s*\S/m.test(fs.readFileSync(path.join(DIR, '..', '..', '.env'), 'utf8'))) { delete env.KAKAO_REST_API_KEY; delete env.KAKAO_CLIENT_SECRET; }
const flag = (n) => process.argv.includes(`--${n}`);
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const site = read('config/site.json');
const sentFile = path.join(DIR, 'kakao-sent.json');
const readSent = () => { try { return JSON.parse(fs.readFileSync(sentFile, 'utf8')); } catch { return {}; } };

function needKeys() {
  if (!env.KAKAO_REST_API_KEY) { console.log('KAKAO_REST_API_KEY가 .env에 없습니다.'); process.exit(1); }
}

async function auth() {
  needKeys();
  const url = authorizeUrl(env);
  await new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://localhost:8080');
      if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
      const code = u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (!code) { res.end('<p>로그인이 완료되지 않았습니다. 터미널을 확인하세요.</p>'); server.close(); reject(new Error(`로그인 실패: ${u.searchParams.get('error_description') ?? '코드 없음'}`)); return; }
      try { await exchangeCode(code, env); res.end('<p>연결되었습니다. 이 창을 닫고 터미널로 돌아가세요.</p>'); resolve(); } catch (e) { res.end('<p>토큰 발급에 실패했습니다. 터미널을 확인하세요.</p>'); reject(e); }
      server.close();
    });
    server.on('error', reject);
    server.listen(8080, '127.0.0.1', () => {
      console.log('아래 주소를 브라우저에서 열어 카카오 로그인과 동의를 진행하세요(본인이 직접).\n');
      console.log(url, '\n');
      console.log('5분 안에 완료하지 않으면 종료됩니다.');
    });
    setTimeout(() => { server.close(); reject(new Error('시간 초과')); }, 5 * 60 * 1000).unref();
  });
  console.log('완료: 토큰을 kakao.token에 저장했습니다(저장소에 올라가지 않는 파일).');
}

// 웹(GitHub Pages)에 오늘 결과가 올라왔는지 확인
async function waitForPages(date, count) {
  const deadline = Date.now() + site.pagesWaitSeconds * 1000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${site.url}data/daily/${date}.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (res.ok && (await res.json()).items?.length === count) return true;
    } catch { /* 다시 시도 */ }
    await sleep(10000);
  }
  return false;
}

async function send() {
  const date = arg('date') ?? kstDate();
  const file = `data/daily/${date}.json`;
  if (!fs.existsSync(path.join(DIR, '..', 'daily', `${date}.json`))) { console.log(`KAKAO: ${date} 결과 파일이 없어 보내지 않습니다.`); return; }
  const day = read(file);
  const { groups, categories } = read('config/groups.json');
  const messages = groups.filter((g) => g.status !== 'archived' && g.kakao?.enabled).map((g) => messageFor(g, day, categories, site.url)).filter(Boolean);
  if (!messages.length) { console.log('KAKAO: 보낼 그룹이 없습니다.'); return; }
  if (flag('dry')) { messages.forEach((m) => console.log(`--- ${m.group}\n${m.text}\n(${m.text.length}자) 버튼 → ${m.url}\n`)); return; }
  needKeys();
  if (!loadToken()) { console.log('KAKAO: 아직 연결되지 않았습니다(node scripts/kakao.mjs auth). 보내지 않고 넘어갑니다.'); return; }
  if (flag('wait') && !(await waitForPages(date, day.items.length))) console.log(`주의: 웹 반영을 ${site.pagesWaitSeconds}초 안에 확인하지 못했지만 그대로 보냅니다.`);
  const sent = readSent();
  let failed = 0;
  for (const m of messages) {
    const key = `${date}:${m.group}`;
    if (sent[key] && !flag('again')) { console.log(`KAKAO: ${m.group} 이미 보냈습니다(건너뜀).`); continue; }
    try { await sendMemo(m, env); sent[key] = new Date().toISOString(); fs.writeFileSync(sentFile, `${JSON.stringify(sent, null, 1)}\n`); console.log(`KAKAO: ${m.group} 전송 완료`); }
    catch (e) { failed++; console.log(`KAKAO: ${m.group} 전송 실패 - ${e.message}`); }
  }
  if (failed) process.exitCode = 1;
}

async function test() {
  needKeys();
  await sendMemo({ text: '시험 메시지입니다. 아래 버튼이 열리면 연결이 정상입니다.', url: site.url }, env);
  console.log('시험 메시지를 보냈습니다. 휴대폰의 카카오톡 "나와의 채팅"을 확인하세요.');
}

const run = { auth, send, test }[process.argv[2]];
if (!run) { console.log('사용법: node scripts/kakao.mjs auth | send [--dry] [--wait] [--date D] [--again] | test'); process.exit(1); }
run().catch((e) => { console.log(`KAKAO 오류: ${e.message}`); process.exit(1); });
