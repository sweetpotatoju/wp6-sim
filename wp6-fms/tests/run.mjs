// WP6 테스트 러너 — node wp6-fms/tests/run.mjs [이름 ...]
// 각 테스트 파일을 별도 프로세스로 실행하고 종료 코드로 통과 여부를 모은다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WP6_DIR } from './lib.mjs';

const ALL = ['server', 'layout', 'compat', 'syntax', 'kernel', 'routing', 'flow', 'deadlock', 'repro', 'network', 'traffic', 'cells', 'glb-nodes', 'ik', 'motion', 'sync', 'ocs', 'recipe', 'timing', 'timing-profile', 'flow-analysis', 'whatif', 'parallel', 'quality', 'report', 'material', 'scenarios', 'tour', 'chat', 'chat-llm', 'endurance', 'asis', 'guard'];   // 단계가 진행되면 여기에 추가
const pick = process.argv.slice(2);
const names = pick.length ? pick : ALL;
let failed = 0;
for (const n of names) {
  const file = path.join(WP6_DIR, 'tests', `${n}.mjs`);
  if (!fs.existsSync(file)) { console.log(`\n■ ${n}\n  FAIL  테스트 파일 없음`); failed++; continue; }
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) failed++;
}
console.log(`\n${failed ? `✕ ${failed}개 테스트 묶음 실패` : `✓ ${names.length}개 테스트 묶음 모두 통과`}`);
process.exit(failed ? 1 : 0);
