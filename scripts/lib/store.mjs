// 설정·후보 파일 읽고 쓰기
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DIR = path.join(ROOT, 'data', 'candidates');
export const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
export const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`); };
// 후보 파일용: 항목을 한 줄에 하나씩 써서 용량을 줄이고 변경 비교를 쉽게 한다
export const writeCompact = (file, { items, ...rest }) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const head = JSON.stringify(rest).slice(0, -1);
  fs.writeFileSync(file, `${head},"items":[\n${items.map((i) => JSON.stringify(i)).join(',\n')}\n]}\n`);
};
export const kstDate = (d = new Date()) => new Date(d.getTime() + 9 * 36e5).toISOString().slice(0, 10);
export const dayFiles = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort() : []);

// 모든 날짜 파일을 합친 후보 (같은 주소는 처음 본 기록 유지)
export function loadPool() {
  const pool = new Map();
  for (const f of dayFiles()) {
    for (const item of JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')).items) if (!pool.has(item.url)) pool.set(item.url, item);
  }
  return pool;
}

export function loadEnv() {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env가 없으면 환경변수만 사용 */ }
}
