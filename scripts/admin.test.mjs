import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminServer } from './lib/admin.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-'));
const group = { id: 'me', key: 'me-1', name: '나', kinds: ['news'], topics: [], sources: [], keywords: {}, target: 10, kakao: { enabled: true } };
const config = { kinds: [], topics: [], categories: [], groups: [group] };
fs.mkdirSync(path.join(root, 'config'));
fs.writeFileSync(path.join(root, 'config/groups.json'), JSON.stringify(config));
fs.writeFileSync(path.join(root, 'config/holidays.json'), JSON.stringify({ note: '메모', holidays: [] }));
fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');

test('설정 화면 서버: 저장, 거절, 비밀 파일 차단', async (t) => {
  const server = createAdminServer({ root, publish: async () => '올림' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, origin = base) => fetch(`${base}/api/save`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  const read = () => JSON.parse(fs.readFileSync(path.join(root, 'config/groups.json'), 'utf8'));
  const { versions } = await (await fetch(`${base}/api/state`)).json();

  // 화면이 읽는 파일은 원래 내용 그대로 나가야 한다
  assert.deepEqual(await (await fetch(`${base}/config/groups.json`)).json(), config);

  for (const p of ['/.env', '/kakao.token', '/scripts/admin.mjs', '/config/%2e%2e%2f.env', '/css/..%2f.env']) assert.equal((await fetch(base + p)).status, 404, p);

  const off = { ...config, groups: [{ ...group, kakao: { enabled: false } }] };
  assert.equal((await post({ name: 'groups', version: versions.groups, data: off }, 'http://evil.test')).status, 403);
  assert.equal((await post({ name: '../.env', version: versions.groups, data: off })).status, 400);
  assert.equal((await post({ name: 'groups', version: versions.groups, data: { ...config, groups: [] } })).status, 400);
  assert.equal(read().groups[0].kakao.enabled, true);

  const ok = await post({ name: 'groups', version: versions.groups, data: off });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).note, '올림');
  assert.equal(read().groups[0].kakao.enabled, false);
  assert.equal((await post({ name: 'groups', version: versions.groups, data: config })).status, 409);

  await post({ name: 'holidays', version: versions.holidays, data: { holidays: [{ date: '2026-12-31', name: '휴무일' }] } });
  const holidays = JSON.parse(fs.readFileSync(path.join(root, 'config/holidays.json'), 'utf8'));
  assert.equal(holidays.note, '메모');
  assert.equal(holidays.holidays.length, 1);
});
