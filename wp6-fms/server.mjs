// WP6 전용 정적 서버 — 기존 server/app-server.mjs와 별개로 동작한다 (Node 내장 모듈만 사용).
//   실행: node wp6-fms/server.mjs  → http://127.0.0.1:8766/wp6-fms/
//   포트: WP6_PORT (기본 8766), 바인드 주소: WP6_HOST (기본 127.0.0.1)
// 공개 범위: wp6-fms/ (data/ 제외), vendor/three/ (읽기 전용), assets/blender/의 허용된 GLB (읽기 전용). GET·HEAD만 허용.
// 예외: POST /api/chat — Claude 대화 중계 (C-12). API 키는 이 서버 프로세스의 환경변수(ANTHROPIC_API_KEY)에만 있고 브라우저로 가지 않는다.
//   키가 없거나 SDK(@anthropic-ai/sdk)가 없으면 503 → 화면은 규칙 기반 대화로 답한다. WP6_CLAUDE=off 이면 중계를 끈다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LLM_MODEL, LLM_TOOLS, LLM_SYSTEM } from './agent/llm-tools.js';

const WP6_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(WP6_DIR, '..');
export const DEFAULT_PORT = 8766;

// 기존 프로젝트 자산 중 WP6가 읽는 GLB (docs/01_existing-analysis-reuse.md 6절)
export const SHARED_GLB = ['arm6', 'amr', 'gantry', 'parts', 'primitives'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
};

// 요청 경로(루트 기준, 앞 '/' 없음)가 공개 범위인가
export function isPublic(rel) {
  if (rel.startsWith('wp6-fms/')) return !rel.startsWith('wp6-fms/data/');
  if (rel.startsWith('vendor/three/')) return true;
  const m = rel.match(/^assets\/blender\/([a-z0-9]+)\.glb$/);
  return !!m && SHARED_GLB.includes(m[1]);
}

// URL 경로 → 루트 기준 상대 경로. 공개 범위 밖이거나 잘못된 경로면 null
export function resolveRequest(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  const rel = path.posix.normalize(p).replace(/^\/+/, '');
  if (rel.startsWith('..') || rel.split('/').includes('..')) return null;
  const file = rel.endsWith('/') || rel === 'wp6-fms' ? path.posix.join(rel, 'index.html') : rel;
  if (!isPublic(file)) return null;
  const abs = path.resolve(ROOT, file);
  return abs.startsWith(ROOT + path.sep) ? { rel: file, abs } : null;
}

// ── Claude 대화 중계 (C-12) ─────────────────────────────
// 상태 없음: 브라우저가 대화 기록(messages)을 통째로 보내고, 응답 content(생각 블록 포함)를 고치지 않고 돌려준다.
let sdk;   // undefined: 아직 안 읽음 · null: 없음
async function claudeClient() {
  if (sdk === undefined) { try { sdk = (await import('@anthropic-ai/sdk')).default; } catch { sdk = null; } }
  if (!sdk) return { error: 'SDK 없음 (npm install 필요)' };
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return { error: 'API 키 없음 (ANTHROPIC_API_KEY)' };
  claudeClient.c ??= new sdk();
  return { client: claudeClient.c, sdk };
}
export function chatEnabled(env = process.env) { return env.WP6_CLAUDE !== 'off' && !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN); }
const MAX_BODY = 2_000_000;
function sendJson(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b), 'Cache-Control': 'no-store' }); res.end(b); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { reject(Object.assign(new Error('요청이 너무 큽니다'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8'))); req.on('error', reject);
  });
}
async function handleChat(req, res) {
  if (process.env.WP6_CLAUDE === 'off') return sendJson(res, 503, { error: 'Claude 중계 꺼짐 (WP6_CLAUDE=off)' });
  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, e.status ?? 400, { error: e.status ? e.message : 'JSON 형식 오류' }); }
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.some((m) => !m || !['user', 'assistant'].includes(m.role))) return sendJson(res, 400, { error: 'messages 형식 오류' });
  const c = await claudeClient();
  if (c.error) return sendJson(res, 503, { error: c.error });
  try {
    // 거절(refusal) 시 서버 측에서 다른 모델로 다시 시도 (server-side fallback, beta) · 대화는 짧은 답이므로 effort low
    const r = await c.client.beta.messages.create({
      model: LLM_MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'low' }, system: LLM_SYSTEM, tools: LLM_TOOLS, messages,
    });
    return sendJson(res, 200, { content: r.content, stop_reason: r.stop_reason, model: r.model, usage: r.usage });
  } catch (e) {
    const S = c.sdk;
    if (e instanceof S.AuthenticationError) return sendJson(res, 503, { error: 'API 키 인증 실패' });
    if (e instanceof S.RateLimitError) return sendJson(res, 429, { error: '요청 한도 초과 — 잠시 뒤 다시' });
    if (e instanceof S.APIConnectionError) return sendJson(res, 502, { error: 'Claude API 연결 실패' });
    if (e instanceof S.APIError) return sendJson(res, 502, { error: `Claude API 오류 ${e.status ?? ''}: ${e.message}` });
    return sendJson(res, 500, { error: e.message });
  }
}

function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/chat/status' && req.method === 'GET') return sendJson(res, 200, { enabled: chatEnabled(), model: LLM_MODEL });
  if (url.pathname === '/api/chat') { if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); } handleChat(req, res).catch((e) => sendJson(res, 500, { error: e.message })); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  if (url.pathname === '/' || url.pathname === '/wp6-fms') { res.writeHead(302, { Location: '/wp6-fms/' }); return res.end(); }
  const r = resolveRequest(url.pathname);
  if (!r) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
  fs.stat(r.abs, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(r.abs).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(r.abs).pipe(res);
  });
}

export function portFromEnv(env = process.env) {
  if (env.WP6_PORT == null || env.WP6_PORT === '') return DEFAULT_PORT;
  const n = Number(env.WP6_PORT);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`WP6_PORT 값이 올바르지 않습니다: ${env.WP6_PORT}`);
  return n;
}

export function startServer({ port = portFromEnv(), host = process.env.WP6_HOST || '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handle);
    server.once('error', reject);
    server.listen(port, host, () => resolve({ server, host, port: server.address().port }));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().then(({ host, port }) => {
    console.log(`WP6 유연생산 10-Cell 시뮬레이터 → http://${host}:${port}/wp6-fms/`);
    console.log(`  폴더: ${WP6_DIR}`);   // 예전 서버(다른 폴더)가 떠 있는지 구분용 (D-15)
    console.log(`  대화: ${chatEnabled() ? `Claude 연결 (${LLM_MODEL}, /api/chat)` : '규칙 기반 (Claude 쓰려면 ANTHROPIC_API_KEY 설정 뒤 다시 실행)'}`);
  }).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `포트가 이미 사용 중입니다. WP6_PORT로 다른 포트를 지정하세요. (${e.message})` : e.message);
    process.exit(1);
  });
}
