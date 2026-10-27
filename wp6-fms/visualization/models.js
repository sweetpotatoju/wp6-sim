// WP6 GLB 모델 등록부 — 코드는 모델 키로만 요청한다 (docs/07 2절 교체 구조).
// GLB가 있으면 그 복제본을, 없으면 null을 돌려주고 호출하는 쪽이 절차적 형상으로 대체한다.
// 노드 이름(TCP·CLAMP_nn_ARM·FLANGE_nnn·HEAD 등)이 같으면 P3.5 기본 형상 → P8 고품질 모델 교체에 코드 수정이 없다.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { WP6_MODEL_KEYS } from '../config/models.js';
import { tuneShadows } from './kit.js';
export { WP6_MODEL_KEYS };
const MODELS = {};

export async function loadWp6Models(base = 'assets/glb/') {
  const loader = new GLTFLoader();
  const res = await Promise.allSettled(WP6_MODEL_KEYS.map(async (k) => { MODELS[k] = (await loader.loadAsync(`${base}${k}.glb`)).scene; }));
  return { loaded: res.filter((r) => r.status === 'fulfilled').length, total: WP6_MODEL_KEYS.length };
}

export function cloneModel(key) {
  const src = MODELS[key];
  if (!src) return null;
  const c = src.clone(true);
  c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return tuneShadows(c);
}

// 이름으로 노드 찾기 (GLTFLoader는 이름의 '.'·공백을 '_'로 바꿀 수 있어 그대로 비교)
export const node = (root, name) => root.getObjectByName(name);
export const nodesByPrefix = (root, prefix) => { const out = []; root.traverse((o) => { if (o.name.startsWith(prefix) && !o.isMesh) out.push(o); }); return out.sort((a, b) => (a.name < b.name ? -1 : 1)); };
