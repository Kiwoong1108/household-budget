'use strict';
/* ===== 📅 여러 날로 나누기: 며칠 치 장보기를 정한 기간에 나눠서 하루 예산에 반영 =====
 * tx.spread = { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } (양 끝 포함)
 * 하루 예산·이월·무지출 계산에만 적용. 월 합계·통계·카테고리 예산은 산 날 기준 그대로.
 */
const dsAdd = (ds, n) => { const d = new Date(ds + 'T00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const spreadDays = (s) => Math.round((new Date(s.to + 'T00:00') - new Date(s.from + 'T00:00')) / 864e5) + 1;
const spreadPer = (t) => Math.round(t.amount / spreadDays(t.spread));
// 그날 하루 예산에 잡히는 변동 지출 (고정·예비비 제외, 나눈 지출은 하루 몫)
function dayVarSpend(ds) {
  let sum = 0;
  db.txs.forEach((t) => {
    if (t.type !== 'expense' || isFixedTx(t) || isReserveTx(t)) return;
    if (t.spread) { if (ds >= t.spread.from && ds <= t.spread.to) sum += spreadPer(t); }
    else if (t.date === ds) sum += t.amount;
  });
  return sum;
}
// 달력: 그날에 나눠 들어간 몫 (산 날 제외)
function daySpreadShare(ds) {
  return db.txs.filter((t) => t.type === 'expense' && t.spread && ds >= t.spread.from && ds <= t.spread.to && t.date !== ds)
    .reduce((a, t) => a + spreadPer(t), 0);
}
const spreadLabel = (t) => `📅 ${t.spread.from.slice(5).replace('-', '/')}~${t.spread.to.slice(5).replace('-', '/')} · 하루 ${won(spreadPer(t))}`;

/* --- 내역 수정 화면 --- */
function spreadCalcText(amount, from, to) {
  if (!from || !to || to < from) return '종료일이 시작일보다 같거나 늦어야 해요';
  const n = spreadDays({ from, to });
  return `${won(amount)}원 → ${n}일 동안 하루 ${won(Math.round(amount / n))}원`;
}
function renderSpreadBox(tx) {
  const isExp = (tx ? tx.type : edit.type) === 'expense';
  $('#spreadBox').hidden = !isExp;
  const s = tx?.spread;
  edit.spreadOn = !!s;
  $('#spreadPanel').hidden = !s; $('#spreadBtn').hidden = !!s;
  const base = $('#dateInput').value || ymd(new Date());
  $('#spFrom').value = s?.from || base; $('#spTo').value = s?.to || dsAdd(base, 2);
  updateSpreadCalc();
}
function updateSpreadCalc() {
  $('#spCalc').textContent = spreadCalcText(parseNum($('#amountInput').value), $('#spFrom').value, $('#spTo').value);
}
$('#spreadBtn').onclick = () => {
  edit.spreadOn = true; $('#spreadPanel').hidden = false; $('#spreadBtn').hidden = true;
  const base = $('#dateInput').value || ymd(new Date());
  $('#spFrom').value = base; $('#spTo').value = dsAdd(base, 2); updateSpreadCalc();
};
$('#spOff').onclick = () => { edit.spreadOn = false; $('#spreadPanel').hidden = true; $('#spreadBtn').hidden = false; };
['#spFrom', '#spTo', '#amountInput'].forEach((s) => $(s).addEventListener('input', updateSpreadCalc));
$('#spFrom').addEventListener('change', updateSpreadCalc); $('#spTo').addEventListener('change', updateSpreadCalc);
function applySpread(tx) {
  const from = $('#spFrom').value, to = $('#spTo').value;
  if (tx.type === 'expense' && edit.spreadOn && from && to && to > from) tx.spread = { from, to };
  else delete tx.spread;
}
