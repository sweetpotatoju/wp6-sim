// config/ 치수를 Blender 스크립트가 읽는 specs.json으로 내보낸다 (단일 원천 유지).
//   node wp6-fms/assets/blender-src/export-specs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTS } from '../../config/products.js';
import { MAIN_JIG, FIXTURES, PANEL, HEM_JIG, TOOLS } from '../../config/jigs.js';
import { CELL_EQUIP } from '../../config/cells.js';
import { WP6_MODEL_KEYS } from '../../config/models.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const press = CELL_EQUIP.C05.equip.find((e) => e.kind === 'hemPress');
const specs = {
  generatedFrom: 'wp6-fms/config/{products,jigs,cells,models}.js',
  modelKeys: WP6_MODEL_KEYS,
  products: Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, { w: p.size.w, d: p.size.d, recipe: p.recipe }])),
  mainJig: MAIN_JIG, fixtures: FIXTURES, panel: PANEL, hemJig: HEM_JIG, tools: TOOLS,
  hemPress: { w: press.w, d: press.d, h: press.h },
};
fs.writeFileSync(path.join(dir, 'specs.json'), JSON.stringify(specs, null, 2));
console.log('specs.json 작성:', Object.keys(specs).join(', '));
