// KPI 추이 · 결과 리포트 (C-10·C-11) — 1분 샘플 · UPH·가동률 계산 · CSV(엑셀 BOM) · 독립 HTML (공정시간 출처 표시)
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { trendPoints, trendSvg, TREND_SERIES } from '../ui/trend.js';
import { reportCsv, reportHtml } from '../ui/report.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('KPI 추이 · 결과 리포트');
const sim = createSim({ seed: 1, scenario: SCENARIOS.normal }); sim.setMode('auto');
runWithOperator(sim, 3 * 3600e3);
const m = sim.model, pts = trendPoints(m);
t.check('1분 샘플 (3시간 ≈ 181개)', Math.abs(m.trend.length - 181) <= 1, `${m.trend.length}개`);
t.check('가동률 0~100% · WIP ≤ 상한 · 누적 출하 단조 증가', pts.every((p) => p.util >= 0 && p.util <= 100.01 && p.wip <= m.cfg.wipCap) && pts.every((p, i) => !i || p.shipped >= pts[i - 1].shipped));
const peak = Math.max(...pts.map((p) => p.uph));
t.check('UPH(30분 환산) 최고치가 전체 평균 UPH 이상 · 생산 끝나면 0으로', peak >= sim.kpi().uph && pts.at(-1).uph === 0, `최고 ${peak.toFixed(1)} · 평균 ${sim.kpi().uph.toFixed(1)}`);
const svgs = TREND_SERIES.map((s) => trendSvg(pts, s));
t.check('차트 4개: 한 차트 한 측정값 · 선 2px · 끝값 라벨 · 접근성 이름', svgs.every((s) => /stroke-width="2"/.test(s) && /aria-label=".+추이, 마지막/.test(s) && (s.match(/<path /g) ?? []).length === 1));
const c = reportCsv(sim, { scenario: 'SC-1' });
t.check('CSV 5종 · 엑셀 한글 BOM · 공정시간 출처 줄', Object.keys(c).length === 5 && Object.values(c).every((x) => x.startsWith('﻿')) && /시연용 추정/.test(c['kpi.csv']) && c['trend.csv'].split('\r\n').length > 150);
const h = reportHtml(sim, { scenario: 'SC-1' });
t.check('HTML 리포트: KPI·추이·셀·생산지시·품질·경보·Agent·OCS 절 · 시연용 추정 표시 · 외부 파일 없음', ['KPI', '추이', '셀', '생산지시', '품질 판단', 'HOLD 경보', 'Agent 제안', 'OCS 명령'].every((s) => h.includes(`<h2>${s}`)) && /시연용 추정/.test(h) && !/<script|<link /.test(h), `${(h.length / 1024).toFixed(0)} KB`);
t.done();
