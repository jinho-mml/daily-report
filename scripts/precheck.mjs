// 공개 저장소에 올리기 전 점검: node scripts/precheck.mjs
// 올라갈 파일만 검사한다(.gitignore에 적은 것은 제외). 개인 금지어는 .precheck-words.txt(올리지 않음)에 한 줄에 하나씩 적는다.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/store.mjs';

const ignoreFile = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
// 이 노트북에서만 제외한 파일(.git/info/exclude)도 올라가지 않으므로 검사하지 않는다
try { ignoreFile.push(...fs.readFileSync(path.join(ROOT, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/).map((l) => l.trim().replace(/^\//, '')).filter((l) => l && !l.startsWith('#'))); } catch { /* 없음 */ }
const ignored = (rel) => ignoreFile.some((p) => (p.endsWith('/') ? rel.startsWith(p) || rel.includes(`/${p}`) : rel === p || rel.endsWith(`/${p}`)));
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  const rel = path.relative(ROOT, full).replaceAll('\\', '/');
  if (e.name === '.git' || ignored(rel) || ignored(`${rel}/`)) return [];
  return e.isDirectory() ? walk(full) : [rel];
});

const words = (() => { try { return fs.readFileSync(path.join(ROOT, '.precheck-words.txt'), 'utf8').split(/\r?\n/).map((w) => w.trim()).filter(Boolean); } catch { return []; } })();
const rules = [
  ['API 키로 보이는 값', /AIza[0-9A-Za-z_-]{30,}/],
  ['GitHub 토큰으로 보이는 값', /(ghp_|github_pat_|gho_)[0-9A-Za-z_]{20,}/],
  ['32자리 16진수(카카오 키 형식)', /\b[0-9a-f]{32}\b/],
  ['이메일 주소', /[\w.+-]+@(?!users\.noreply\.github\.com|example\.)[\w-]+\.[\w.-]+/],
  ['내 PC 경로', /[A-Za-z]:\\(Users|Web)\\/],
  ['키 이름 뒤에 값이 있음', /(API_KEY|SECRET|TOKEN)\s*=\s*(?!%s)\S{8,}/],
];
const problems = [];
for (const rel of walk(ROOT)) {
  const size = fs.statSync(path.join(ROOT, rel)).size;
  if (size > 2e6) problems.push(`${rel}: 파일이 큼 (${Math.round(size / 1e6)}MB)`);
  if (/\.(png|jpe?g|gif|ico|woff2?)$/i.test(rel)) continue;
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const [label, re] of rules) if (re.test(line)) problems.push(`${rel}:${i + 1}: ${label}`);
    for (const w of words) if (line.includes(w)) problems.push(`${rel}:${i + 1}: 금지어 '${w}'`);
  });
}
if (!ignoreFile.includes('.env') || !ignoreFile.includes('.claude/')) problems.push('.gitignore에 .env 또는 .claude/ 가 없음');

const files = walk(ROOT);
console.log(`올라갈 파일 ${files.length}개, 금지어 ${words.length}개 사용`);
if (problems.length) {
  console.log(`\n문제 ${problems.length}건:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('문제 없음');
