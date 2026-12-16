// 매일 아침 실행 묶음 (이 노트북 전용)
//   node scripts/daily.mjs start            영업일 확인 → 수집 → 규칙 선별(AI 입력 파일 만들기)
//   node scripts/daily.mjs finish [--fallback] [--no-kakao]   게시 → GitHub 업로드 (→ 카카오톡)
//        --no-kakao  카카오톡은 보내지 않음 (클라우드 실행: GitHub Actions의 kakao 작업이 보냄)
// 오늘 AI 결과가 이미 게시돼 있으면(클라우드가 먼저 올림) start·finish 모두 페이지는 그대로 두고 카카오톡만 보낸다
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { read, kstDate } from './lib/store.mjs';
import { isBusinessDay, parseDate } from '../js/lib.js';

const today = kstDate();
const run = (file, args = []) => spawnSync(process.execPath, [`scripts/${file}`, ...args], { stdio: 'inherit' }).status ?? 1;

// 새 터미널이 아니면 PATH에 Git이 없을 수 있어 기본 설치 위치도 찾아 본다
const gitExe = ['git', 'C:\\Program Files\\Git\\cmd\\git.exe'].find((g) => spawnSync(g, ['--version']).status === 0);
const git = (...args) => spawnSync(gitExe, args, { encoding: 'utf8' });

const mode = process.argv[2];
const inActions = Boolean(process.env.GITHUB_ACTIONS);

// 클라우드가 먼저 올린 오늘 결과가 있을 수 있으니 최신 main을 받는다 (GitHub Actions에서는 이미 최신)
function syncMain() {
  if (!gitExe || inActions) return;
  const sync = git('pull', '-q', '--rebase', '--autostash', 'origin', 'main');
  if (sync.status !== 0) { git('rebase', '--abort'); console.log(`주의: 최신 내용을 받지 못했습니다. 그대로 진행합니다.\n${sync.stderr}`); }
}
// 오늘 AI 결과가 이미 게시돼 있으면(클라우드가 08시 전에 올린 경우) 페이지는 그대로 두고 카카오톡만 보낸다
function alreadyPublished() { try { return read(`data/daily/${today}.json`).mode === 'ai'; } catch { return false; } }
function kakaoOnly(noKakao) {
  if (!noKakao && !inActions) run('kakao.mjs', ['send']);
  console.log(`SKIP: ${today} 결과가 이미 게시돼 있어 페이지는 그대로 둡니다. 아무것도 더 하지 않고 종료하세요.`);
  process.exit(0);
}

if (mode === 'start') {
  const { holidays } = read('config/holidays.json');
  if (!isBusinessDay(parseDate(today), holidays)) { console.log(`SKIP: ${today}은 영업일이 아닙니다. 아무것도 하지 않고 종료하세요.`); process.exit(0); }
  syncMain();
  if (alreadyPublished()) kakaoOnly(false);
  console.log(`== 1/2 수집 ${today}`);
  if (run('collect.mjs') !== 0) console.log('주의: 모든 출처 수집이 실패했습니다. 있는 자료로 계속합니다.');
  console.log('== 2/2 규칙 선별');
  if (run('select.mjs') !== 0) { console.log('오류: 선별 실패. 중단하세요.'); process.exit(1); }
  console.log('\nREADY: data/candidates/ai-input.txt 를 한 번 읽고 ai-output.json 을 쓴 뒤 node scripts/daily.mjs finish 를 실행하세요.');
} else if (mode === 'finish') {
  const noKakao = process.argv.includes('--no-kakao');
  const passthrough = process.argv.slice(3).filter((a) => a !== '--no-kakao');
  syncMain();
  if (alreadyPublished() && !process.argv.includes('--force')) kakaoOnly(noKakao);
  const code = run('publish.mjs', passthrough);
  if (code !== 0) { console.log('FAIL: 게시 실패. 오류를 한 번만 고쳐 다시 실행하고, 그래도 안 되면 --fallback 으로 실행하세요.'); process.exit(code); }
  if (!gitExe) { console.log('FAIL: Git을 찾지 못했습니다. 게시 파일은 만들어졌지만 GitHub에는 올리지 못했습니다.'); process.exit(1); }
  git('add', 'data/daily', 'data/index.json');
  if (git('diff', '--cached', '--quiet').status === 0) { console.log('올릴 변경이 없습니다.'); process.exit(0); }
  const commit = git('commit', '-q', '-m', `data: publish ${today}`);
  if (commit.status !== 0) { console.log(`FAIL: 커밋 실패\n${commit.stderr}`); process.exit(1); }
  const pull = git('pull', '--rebase', '--autostash', 'origin', 'main');
  if (pull.status !== 0) git('rebase', '--abort'); // 충돌로 멈춘 채 남지 않게 되돌린다
  const push = pull.status === 0 ? git('push', 'origin', 'main') : pull;
  if (push.status !== 0) { console.log(`FAIL: GitHub 업로드 실패\n${push.stderr}`); process.exit(1); }
  console.log(`UPLOADED: ${today} 결과를 GitHub에 올렸습니다.`);
  if (noKakao) { console.log('KAKAO: 이 실행에서는 보내지 않습니다(GitHub Actions kakao 작업이 보냄).'); process.exit(0); }
  // 웹에 반영되는 것을 확인한 뒤 카카오톡으로 알림 (연결 전이면 건너뛴다)
  run('kakao.mjs', ['send', '--wait']);
} else {
  console.log('사용법: node scripts/daily.mjs start | finish [--fallback] [--no-kakao]');
  process.exit(1);
}
