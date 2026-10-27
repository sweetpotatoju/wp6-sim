// WP6 전용 서버 독립 실행 검증 (지시서 15절: "WP6 전용 서버가 독립 실행되는지")
import { spawn } from 'node:child_process';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';
import { startServer, portFromEnv, resolveRequest, DEFAULT_PORT } from '../server.mjs';

const t = suite('WP6 서버');

// 1) 포트 설정
t.check('기본 포트 8766', portFromEnv({}) === DEFAULT_PORT && DEFAULT_PORT === 8766);
t.check('WP6_PORT 환경변수 반영', portFromEnv({ WP6_PORT: '9123' }) === 9123);
let threw = false; try { portFromEnv({ WP6_PORT: 'abc' }); } catch { threw = true; }
t.check('잘못된 WP6_PORT 거부', threw);

// 2) 경로 판정
t.check('경로 탈출 거부', resolveRequest('/wp6-fms/../server/app-server.mjs') === null && resolveRequest('/%2e%2e/package.json') === null);
t.check('wp6-fms/data 비공개', resolveRequest('/wp6-fms/data/x.json') === null);

// 3) 실제 요청 (임의 포트)
const { server, port } = await startServer({ port: 0 });
const get = async (p, method = 'GET') => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, redirect: 'manual' }); return { status: r.status, type: r.headers.get('content-type') ?? '', body: method === 'GET' ? await r.arrayBuffer() : null, loc: r.headers.get('location') }; };
const ok = [
  ['/wp6-fms/', 'text/html'], ['/wp6-fms/app/main.js', 'text/javascript'], ['/wp6-fms/config/layout.js', 'text/javascript'],
  ['/vendor/three/three.module.js', 'text/javascript'], ['/vendor/three/addons/controls/OrbitControls.js', 'text/javascript'],
  ['/assets/blender/arm6.glb', 'model/gltf-binary'], ['/assets/blender/amr.glb', 'model/gltf-binary'],
];
for (const [p, type] of ok) { const r = await get(p); t.check(`200 ${p}`, r.status === 200 && r.type.startsWith(type), `${r.status} ${r.type}`); }
const blocked = ['/index.html', '/js/sim.js', '/server/app-server.mjs', '/package.json', '/.env', '/assets/blender/truck.glb', '/assets/doortrim.png', '/wp6-fms/data/a.txt'];
for (const p of blocked) { const r = await get(p); t.check(`404 ${p} (기존 프로젝트 비공개)`, r.status === 404, String(r.status)); }
const root = await get('/');
t.check('/ → /wp6-fms/ 이동', root.status === 302 && root.loc === '/wp6-fms/');
t.check('POST 거부', (await fetch(`http://127.0.0.1:${port}/wp6-fms/`, { method: 'POST' })).status === 405);
// Claude 대화 중계 (C-12): 키가 없으면 503(화면은 규칙 기반) · 형식 오류 400 · GET 405 · 키는 응답에 나오지 않음
{
  const saved = { k: process.env.ANTHROPIC_API_KEY, a: process.env.ANTHROPIC_AUTH_TOKEN };
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  const post = (body) => fetch(`http://127.0.0.1:${port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const st = await (await fetch(`http://127.0.0.1:${port}/api/chat/status`)).json();
  t.check('/api/chat/status — 키 없음 → enabled false', st.enabled === false && st.model === 'claude-opus-5-5', JSON.stringify(st));
  const r503 = await post(JSON.stringify({ messages: [{ role: 'user', content: '안녕' }] }));
  t.check('/api/chat — 키 없으면 503 + 사유', r503.status === 503 && /키|SDK/.test((await r503.json()).error));
  t.check('/api/chat — 형식 오류 400', (await post('{bad')).status === 400 && (await post(JSON.stringify({ messages: [{ role: 'system', content: 'x' }] }))).status === 400);
  t.check('/api/chat — GET 405', (await fetch(`http://127.0.0.1:${port}/api/chat`)).status === 405);
  if (saved.k != null) process.env.ANTHROPIC_API_KEY = saved.k;
  if (saved.a != null) process.env.ANTHROPIC_AUTH_TOKEN = saved.a;
}
server.close();

// 4) 별도 프로세스로 실행 + WP6_PORT 반영
const testPort = 20000 + (process.pid % 20000);
const child = spawn(process.execPath, [path.join(WP6_DIR, 'server.mjs')], { env: { ...process.env, WP6_PORT: String(testPort) }, stdio: ['ignore', 'pipe', 'pipe'] });
const line = await new Promise((resolve) => {
  let out = ''; const done = (v) => { clearTimeout(timer); resolve(v); };
  const timer = setTimeout(() => done(out), 8000);
  child.stdout.on('data', (d) => { out += d; if (out.includes('http://')) done(out); });
  child.stderr.on('data', (d) => { out += d; });
});
t.check('server.mjs 단독 실행', line.includes(`:${testPort}/wp6-fms/`), line.trim());
try { const r = await fetch(`http://127.0.0.1:${testPort}/wp6-fms/`); t.check('단독 실행 서버 응답', r.status === 200); } catch (e) { t.check('단독 실행 서버 응답', false, e.message); }
child.kill();
t.done();
