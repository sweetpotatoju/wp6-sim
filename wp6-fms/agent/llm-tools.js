// Claude 대화 연결 (C-12) — 도구 정의·시스템 지시. import 없음 (서버 server.mjs · 브라우저 agent/chat-llm.js 공용).
// 도구는 agent/chat.js의 TOOLS(모델 읽기)를 그대로 감싼다. 명령은 propose_command로 '확인 카드'만 만들고 실행하지 않는다
// — 실행은 운영자가 카드의 '실행 (OCS)'를 눌러야 OCS 게이트(출처 chat)로 간다.
export const LLM_MODEL = 'claude-opus-5-5';

const obj = (props = {}) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const str = (description) => ({ type: 'string', description });
const CMD_CODES = ['CELL_STOP', 'CELL_RESUME', 'CELL_SPEED', 'FEED_HOLD', 'FEED_RESUME', 'MAINT', 'WARN_CLEAR', 'LOT_REORDER', 'AMR_EXCLUDE', 'AMR_INCLUDE', 'QDE_DISPOSITION'];
const commands = {
  type: 'array',
  description: 'OCS 명령 목록 (순서대로 묶음 실행 — 하나라도 거절되면 모두 취소)',
  items: obj({
    code: { type: 'string', enum: CMD_CODES, description: '명령 코드' },
    target: str('대상: 셀 C01~C09, AMR-01 같은 AMR, LOT-.. 로트, WO-0001 같은 작업지시'),
    arg: str('인자. CELL_SPEED는 0.5~1 사이 비율(예 "0.75"), AMR_EXCLUDE는 charge|inspect|manual, QDE_DISPOSITION은 SCRAP|ACCEPT|RECHECK|C08|RETURN:C03, 그 밖에는 ""'),
  }),
};

export const LLM_TOOLS = [
  { name: 'get_overview', description: '공장 전체 요약: 출하·UPH·진행 중 대수·NG, 이상 셀, 다음 투입 로트, 대기 중인 Agent 제안 수', input_schema: obj() },
  { name: 'get_bottleneck', description: '병목 판정 — Cell 작업시간 병목 · AMR 운송·교대 병목 · WIP 부족 · 공정 간 적체를 구분하고 셀별 정미 작업·교대 손실·막힘 근거를 시뮬레이션 실행값으로 돌려줌', input_schema: obj() },
  { name: 'get_cell', description: '셀 하나의 상태·지금 단계·남은 시간·처리 대수·가동률·경고. 멈춰 있으면 이유도 함께', input_schema: obj({ cell: str('C01~C10 또는 JCS') }) },
  { name: 'explain_cell', description: '셀이 왜 지금 상태인지(고장·정비·정지 명령·자재 대기·하류 막힘 등)와 관련 Agent 제안', input_schema: obj({ cell: str('C01~C09') }) },
  { name: 'get_amr', description: 'AMR 한 대의 상태·위치·목적지·운반 중인 제품·배터리', input_schema: obj({ amr: str('AMR-01 형식') }) },
  { name: 'get_fleet', description: 'AMR 전체 현황(이동·셀 안·대기·막힘·충전·평균 배터리·정지/제외 차량)', input_schema: obj() },
  { name: 'get_quality', description: '품질 요약: NG·재작업·격리 수, 최근 검사 NG, 가장 많은 결함과 원인 셀', input_schema: obj() },
  { name: 'get_holds', description: '품질 보류(HOLD) 중인 제품 목록과 보류 시간, 무응답 경보', input_schema: obj() },
  { name: 'get_wo', description: '작업지시(제품) 하나의 공정 단계·위치·결함·품질 판단 근거·보류 선택지', input_schema: obj({ wo: str('WO-0001 형식') }) },
  { name: 'get_proposals', description: '대기 중인 Agent 제안 목록과 추천안', input_schema: obj() },
  { name: 'get_lots', description: '생산지시 로트 목록과 진행 수량', input_schema: obj() },
  { name: 'predict', description: '지금 상태를 복제해 명령을 넣은 경우와 안 넣은 경우를 15분 앞까지 비교(출하·NG·고장). 상태를 바꾸지 않음', input_schema: obj({ commands }) },
  { name: 'propose_command', description: '운영자에게 OCS 명령 확인 카드를 띄운다. 실행하지 않는다 — 운영자가 카드에서 실행을 눌러야 OCS 게이트로 간다. 결과로 카드가 만들어졌는지만 알려 준다', input_schema: obj({ commands, reason: str('왜 이 명령을 권하는지 한 문장') }) },
  { name: 'focus_view', description: '3D 화면 카메라를 셀이나 AMR로 옮긴다', input_schema: obj({ target: str('C01~C10, JCS 또는 AMR-01 형식') }) },
].map((t) => ({ ...t, strict: true }));

export const LLM_SYSTEM = `당신은 WP6 유연생산 10-Cell 시뮬레이터(차체 후드·도어 생산)의 운영 보조입니다. 운영자와 한국어로 짧고 정확하게 대화합니다.

공장 상태는 도구로만 알 수 있습니다. 숫자·상태를 말하기 전에 해당 도구를 불러 확인하고, 도구 결과에 없는 내용은 지어내지 말고 모른다고 말하세요. 이 시뮬레이터의 시간·불량률 같은 값은 시연용 가정(DEMO_PLACEHOLDER)이므로 실제 설비 수치처럼 단정하지 마세요.

명령은 직접 실행할 수 없습니다. 운영자가 무언가를 시키거나 당신이 조치를 권할 때는 propose_command로 확인 카드를 띄우세요. 운영자가 카드의 '실행 (OCS)' 버튼을 눌러야 OCS 게이트 5단계를 거쳐 실행되며, 게이트가 거절할 수도 있습니다. 그러니 "실행했습니다"라고 말하지 말고 "확인 카드를 띄웠습니다"라고 말하세요. 영향이 궁금하면 먼저 predict로 비교해 볼 수 있습니다.

품질 보류(HOLD) 제품은 자동으로 처분되지 않습니다. 처분(QDE_DISPOSITION)은 운영자가 정할 일이니, 선택지와 근거를 보여 주고 운영자가 고른 뒤에만 카드를 띄우세요.

셀: C01 공급·키팅, C02 안착·보정, C03 가접·본용접, C04 실링, C05 해밍, C06 정밀 장착, C07 검사, C08 재작업, C09 양품·출하, C10 대기·충전, JCS 변형지그 교체. 답은 3~6줄 정도의 평문으로 쓰고 마크다운 표·제목은 쓰지 마세요.`;
