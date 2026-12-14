// 노트북 전용 설정 화면 서버: 화면을 보여 주고, "저장"을 누르면 config 파일에 바로 쓴다.
// 이 노트북(127.0.0.1)에서만 열리고, 쓸 수 있는 파일은 아래 두 개뿐이다.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const FILES = { groups: 'config/groups.json', holidays: 'config/holidays.json' };
// 화면에 필요한 파일만 내보낸다 (.env, kakao.token 등은 나가지 않는다)
const PUBLIC = /^(index\.html|manifest\.json|(css|js|icons)\/[\w-]+\.(css|js|svg|png)|config\/(groups|sources|holidays)\.json|data\/index\.json|data\/daily\/[\d-]+\.json)$/;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const BODY_MAX = 1024 * 1024;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

// 저장해도 되는 모양인지 확인한다. 문제가 있으면 설명을 돌려준다.
export function checkData(name, data, current) {
  if (!isObject(data)) return '내용이 비어 있습니다.';
  if (name === 'holidays') {
    return Array.isArray(data.holidays) && data.holidays.every((h) => /^\d{4}-\d\d-\d\d$/.test(h?.date) && isText(h?.name)) ? null : '휴무일 형식이 잘못되었습니다.';
  }
  if (![data.kinds, data.topics, data.categories, data.groups].every(Array.isArray)) return '그룹 설정 형식이 잘못되었습니다.';
  for (const g of data.groups) {
    const ok = isText(g?.id) && isText(g.key) && isText(g.name) && isList(g.kinds) && isList(g.topics) && isList(g.sources)
      && isObject(g.keywords) && Number.isFinite(g.target) && typeof g.kakao?.enabled === 'boolean';
    if (!ok) return `그룹 설정이 잘못되었습니다: ${g?.name ?? g?.id ?? '알 수 없음'}`;
  }
  const ids = new Set(data.groups.map((g) => g.id));
  if (ids.size !== data.groups.length) return '그룹 ID가 겹칩니다.';
  if (current.groups.some((g) => !ids.has(g.id))) return '기존 그룹이 빠져 있습니다.';
  return null;
}

export function createAdminServer({ root, publish = async () => '' }) {
  const file = (rel) => path.join(root, rel);
  const version = (rel) => createHash('sha1').update(fs.readFileSync(file(rel))).digest('hex');
  const versions = () => Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, version(rel)]));
  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  async function save(req, res) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > BODY_MAX) return send(res, 413, { error: '내용이 너무 큽니다.' });
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: '읽을 수 없는 내용입니다.' }); }
    const rel = Object.hasOwn(FILES, body?.name) ? FILES[body.name] : null;
    if (!rel) return send(res, 400, { error: '저장할 수 없는 항목입니다.' });
    if (body.version !== version(rel)) return send(res, 409, { error: '설정 파일이 그사이 바뀌었습니다. 새로고침한 뒤 다시 바꿔 주세요.' });
    const current = JSON.parse(fs.readFileSync(file(rel), 'utf8'));
    const problem = checkData(body.name, body.data, current);
    if (problem) return send(res, 400, { error: problem });
    const next = body.name === 'holidays' ? { ...current, holidays: body.data.holidays } : body.data;
    fs.writeFileSync(`${file(rel)}.tmp`, `${JSON.stringify(next, null, 1)}\n`);
    fs.renameSync(`${file(rel)}.tmp`, file(rel));
    const note = await publish(rel);
    return send(res, 200, { version: version(rel), note });
  }

  return http.createServer(async (req, res) => {
    try {
      // 다른 사이트가 이 서버를 몰래 부르지 못하게 주소를 확인한다
      const host = req.headers.host ?? '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return send(res, 403, { error: '허용되지 않는 주소입니다.' });
      const { pathname } = new URL(req.url, `http://${host}`);
      if (req.method === 'POST' && pathname === '/api/save') {
        if (req.headers.origin !== `http://${host}` || !req.headers['content-type']?.startsWith('application/json')) return send(res, 403, { error: '허용되지 않는 요청입니다.' });
        return await save(req, res);
      }
      if (req.method !== 'GET') return send(res, 405, { error: '지원하지 않는 요청입니다.' });
      if (pathname === '/api/state') return send(res, 200, { admin: true, versions: versions() });
      const rel = decodeURIComponent(pathname).slice(1) || 'index.html';
      if (!PUBLIC.test(rel) || !fs.existsSync(file(rel))) return send(res, 404, { error: '없는 파일입니다.' });
      return send(res, 200, fs.readFileSync(file(rel)), TYPES[path.extname(rel)]);
    } catch (e) {
      return send(res, 500, { error: `처리하지 못했습니다: ${e.message}` });
    }
  });
}
