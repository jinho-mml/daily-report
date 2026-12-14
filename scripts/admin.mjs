// 설정 화면 열기: node scripts/admin.mjs  (끝낼 때는 창을 닫는다)
//   --no-open   브라우저를 열지 않음    --no-push   저장만 하고 GitHub에는 올리지 않음
import { spawnSync } from 'node:child_process';
import { createAdminServer } from './lib/admin.mjs';
import { ROOT } from './lib/store.mjs';

const PORT = 5180;
const URL_ = `http://127.0.0.1:${PORT}/#/groups`;
const flag = (n) => process.argv.includes(`--${n}`);
const gitExe = ['git', 'C:\\Program Files\\Git\\cmd\\git.exe'].find((g) => spawnSync(g, ['--version']).status === 0);
const git = (...args) => spawnSync(gitExe, args, { cwd: ROOT, encoding: 'utf8' });
const openBrowser = () => { if (!flag('no-open')) spawnSync('cmd', ['/c', 'start', '', URL_]); };

// 저장한 설정을 GitHub에도 올려 웹 화면과 맞춘다. 실패해도 파일은 저장되어 09시 작업에 적용된다.
async function publish(rel) {
  if (flag('no-push')) return 'GitHub에는 올리지 않았습니다.';
  const later = '09시 작업에는 적용되지만 GitHub에는 올리지 못했습니다';
  if (!gitExe) return `${later}(Git 없음).`;
  if (spawnSync(process.execPath, ['scripts/precheck.mjs'], { cwd: ROOT }).status !== 0) return `${later}(올리기 전 점검에서 걸림: node scripts/precheck.mjs).`;
  git('add', rel);
  if (git('diff', '--cached', '--quiet', '--', rel).status !== 0 && git('commit', '-q', '-m', `settings: update ${rel}`, '--', rel).status !== 0) return `${later}(커밋 실패).`;
  if (git('pull', '--rebase', '--autostash', 'origin', 'main').status !== 0 || git('push', 'origin', 'main').status !== 0) return `${later}(업로드 실패).`;
  return 'GitHub에도 올렸습니다.';
}

const server = createAdminServer({ root: ROOT, publish });
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log('설정 화면이 이미 열려 있습니다. 브라우저만 엽니다.'); openBrowser(); process.exit(0); }
  console.log(`설정 화면을 열지 못했습니다: ${e.message}`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`설정 화면: ${URL_}`);
  console.log('바꾼 뒤 화면의 "저장"을 누르세요. 끝나면 이 창을 닫으면 됩니다.');
  openBrowser();
});
