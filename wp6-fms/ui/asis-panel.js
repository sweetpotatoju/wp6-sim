// AS-IS 운영 현황 패널 (오른쪽) · 공정 상세 (왼쪽) — 라인 모델 KPI를 HTML 문자열로. three.js 없음 (docs/20).
import { ASIS_STATIONS as S, ASIS_ORDER, ASIS_LINE, ASIS_REF } from '../config/asis.js';
import { workU } from '../asis/line.js';

const KO = { BUSY: '작업', XFER: '이송', BLOCKED: '막힘', STARVED: '대기', WAIT_MAT: '부품 대기', DOWN: '설비 정지' };
const COL = { BUSY: '#3ddc84', XFER: '#4fa3ff', BLOCKED: '#ffc65a', STARVED: '#5b6b82', WAIT_MAT: '#ff6b6b', DOWN: '#c62828' };
const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const pct = (v) => `${(v * 100).toFixed(0)}%`;
const fmt = (s) => (s == null ? '-' : s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${s.toFixed(0)}초`);

function bar(share) {   // 상태별 시간 비중 띠
  return `<span class="ad-bar">${['BUSY', 'XFER', 'BLOCKED', 'WAIT_MAT', 'DOWN', 'STARVED'].map((k) => (share[k] > 0.001 ? `<i style="width:${(share[k] * 100).toFixed(1)}%;background:${COL[k]}" title="${KO[k]} ${pct(share[k])}"></i>` : '')).join('')}</span>`;
}

export function asisDashHTML(line, { local, scenario } = {}) {
  const k = line.kpi(), simH = k.t / 3600000, run = line.model.run;
  const rows = ASIS_ORDER.map((id) => {
    const c = k.cells[id], s = S[id];
    return `<tr data-cell="${id}" class="${id === k.busiest && simH > 0.05 ? 'hot' : ''}"><td><b>${id}</b></td><td>${esc(s.name)}${id === ASIS_ORDER[0] ? ' <small>(보조)</small>' : ''}</td><td class="map">${s.tobe.join('·')}</td><td class="num">${(c.ct).toFixed(0)}</td><td><span class="ad-st" style="color:${COL[c.state]}">${KO[c.state]}</span></td><td>${bar(c.share)}</td><td class="num">${pct(c.occ)}</td></tr>`;
  }).join('');
  const racks = Object.entries(k.racks).map(([key, n]) => `${line.model.racks[key].label} ${n}`).join(' · ');
  return `<div class="ad-top"><b>라인 현황</b> AS-IS 현행 라인 · 후드 조립 <span class="est" title="${esc(ASIS_REF.note)}">${local ? esc(local) : '시연용 가정값'}</span></div>
  <div class="ad-body">
    ${scenario ? `<p class="ad-sc">시나리오 <b>${esc(scenario.id)}</b> ${esc(scenario.label)}</p>` : ''}
    <div class="ad-kpis">
      <div><small>완성(팔레트 적재)</small><b>${k.shipped}</b></div>
      <div><small>UPH 실행 / 이론</small><b>${simH > 0.05 ? k.uph.toFixed(1) : '-'}</b><small>/ ${k.uphNominal.toFixed(1)}</small></div>
      <div><small>평균 리드타임</small><b>${fmt(k.lead)}</b></div>
      <div><small>진행 중</small><b>${k.wip}</b></div>
    </div>
    <h4>공정별 상태 <small>To-Be 대응 셀 · C/T(초) · 시간 비중 · 점유율</small></h4>
    <table class="ad-tab"><thead><tr><th></th><th>공정</th><th>To-Be</th><th>C/T</th><th>상태</th><th>시간 비중</th><th>점유</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="ad-legend">${['BUSY', 'XFER', 'BLOCKED', 'WAIT_MAT', 'DOWN', 'STARVED'].map((s) => `<i style="background:${COL[s]}"></i>${KO[s]}`).join(' ')}</p>
    <h4>병목·물류·인력</h4>
    <ul class="ad-list">
      <li>병목: <b>${k.bottleneckNominal} ${esc(S[k.bottleneckNominal].name)}</b> (C/T가 가장 긴 공정 — 라인 전체 속도를 정함)${simH > 0.05 ? ` · 실행 중 가장 바쁜 공정 ${k.busiest} (점유 ${pct(k.cells[k.busiest].occ)})` : ''}</li>
      <li>작업자 ${k.operators}명 · 로봇 ${k.robots}대 · 지게차 2대 (공급 ${k.forklift.supply}회 · 출하 ${k.forklift.ship}회)</li>
      <li>부품: ${racks} · 서브 대차 ${k.subBuf}/${run.subBuf} · 팔레트 ${k.pallet}/${k.palletCap}</li>
    </ul>
    <h4>현행 방식의 특징 (To-Be와 비교)</h4>
    <ul class="ad-list muted">
      <li>같은 건물·로봇·지그·설비 모델 — 다른 것은 공정 구성: 지그가 AMR이 아니라 고정 받침대 위</li>
      <li>공정 순서·설비 위치 고정 — 이 모델은 공정 사이 버퍼를 두지 않아(가정) 한 공정이 늦으면 앞 공정이 막힘</li>
      <li>패널·서브파트는 작업자가 랙에서 들어 투입 · 랙 보충과 완성품 반출은 지게차</li>
      <li>후드 한 품종만 다룸 — 품종 전환(지그 교체)·불량·재작업은 이 모델에 없음</li>
      <li>To-Be는 셀 단위 작업 + AMR 이송 + OCS·Agent 판단 → 상단 <b>TO-BE</b> 버튼으로 비교</li>
    </ul>
    <p class="ad-note">${esc(ASIS_REF.note)}. 공정 간 이송 ${run.xferS}초 · 수작업 변동 ±${(run.manualCv * 100).toFixed(0)}%. 공정을 클릭하면 상세.</p>
  </div>`;
}

export function asisStationHTML(line, id, t) {
  const s = S[id], m = line.model, st = m.st[id], c = line.kpi().cells[id];
  const u = workU(st, t), li = ASIS_LINE.indexOf(id);
  const flow = li < 0 ? `보조 공정 → ${ASIS_LINE[0]} (서브 대차 ${m.run.subBuf}칸)` : `${li ? ASIS_LINE[li - 1] : `${ASIS_ORDER[0]} 대차`} → <b>${id}</b> → ${ASIS_LINE[li + 1] ?? '팔레트'}`;
  return `<div class="cd-head"><b>${id}</b> ${esc(s.name)} <button type="button" data-close title="ESC">✕</button></div>
  <p class="muted">${esc(s.sub)}</p>
  <table>
    <tr><th>흐름</th><td>${flow}</td></tr>
    <tr><th>상태</th><td><span class="st">${KO[st.state]}</span>${st.job && st.job !== 'SUB' ? ` · 제품 ${st.job}` : ''}${u != null ? ` · 진행 ${Math.round(u * 100)}%` : ''}</td></tr>
    <tr><th>To-Be</th><td>${s.tobe.join(' · ')} <span class="muted">(같은 일을 하는 셀)</span></td></tr>
    <tr><th>C/T</th><td>${(st.ct / 1000).toFixed(0)}초 <span class="muted">(${st.ctSet ? '시나리오·로컬 값' : '가정'}) · 작업 ${(st.work / 1000).toFixed(0)}초${st.work < st.ct ? ` + 이송 ${((st.ct - st.work) / 1000).toFixed(0)}초` : ''}</span></td></tr>
    <tr><th>처리</th><td>${st.done}대</td></tr>
    <tr><th>로봇</th><td>${s.robots.length ? s.robots.map((r) => `${r.id} (${{ spotgun: '스폿건', nozzle: '실러 노즐', vacuum: '진공 그리퍼' }[r.tool] ?? r.tool})`).join('<br>') : '없음'}</td></tr>
    <tr><th>작업자</th><td>${s.operators.length ? s.operators.map((o) => `${o.id} ${esc(o.role)}`).join('<br>') : '없음'}</td></tr>
    ${s.takes.length ? `<tr><th>부품</th><td>${s.takes.map((key) => `${m.racks[key].label} 남은 ${m.racks[key].stock}`).join('<br>')}</td></tr>` : ''}
  </table>
  <h4>시간 비중</h4>
  <ul>${Object.entries(c.share).filter(([, v]) => v > 0.0005).map(([k2, v]) => `<li>${KO[k2]} ${pct(v)}</li>`).join('')}</ul>
  <p class="muted">배치·로봇·작업자·시간은 시연용 가정입니다.</p>`;
}
