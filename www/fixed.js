'use strict';
/* ===== 고정 탭: 구독·월세·통신비 같은 고정 지출/수입 =====
 * recur 필드: id, type, memo(이름), emoji, amount, cat, cycle('month'|'year'), month(매년일 때 0~11),
 *             day, pay, start(YYYY-MM-DD), auto(자동 기록), active, endedAt, since/done(자동 기록용)
 */
const FIXED_PRESETS = [
  { name: '넷플릭스', emoji: '🎬', cat: 'hobby' }, { name: '유튜브 프리미엄', emoji: '▶️', cat: 'hobby' },
  { name: '쿠팡와우', emoji: '🚀', cat: 'shop' }, { name: '멜론', emoji: '🎵', cat: 'hobby' },
  { name: '스포티파이', emoji: '🎧', cat: 'hobby' }, { name: '디즈니+', emoji: '🏰', cat: 'hobby' },
  { name: '티빙', emoji: '📺', cat: 'hobby' }, { name: '웨이브', emoji: '🌊', cat: 'hobby' },
  { name: 'ChatGPT', emoji: '🤖', cat: 'hobby' }, { name: '네이버플러스', emoji: '🟢', cat: 'shop' },
  { name: '배민클럽', emoji: '🛵', cat: 'food' }, { name: '월세', emoji: '🏠', cat: 'house' },
  { name: '관리비', emoji: '🏢', cat: 'house' }, { name: '통신비', emoji: '📱', cat: 'phone' },
];

/* --- 계산 도우미 --- */
const dayOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
function billDate(r, y, m) { // 그 달의 결제일 (말일 보정)
  return new Date(y, m, Math.min(r.day, new Date(y, m + 1, 0).getDate()));
}
function sameName(r, t) {
  if (t.type !== r.type) return false;
  if (t.recur === r.id) return true;
  const a = nkey(r.memo);
  if (a.length < 2) return false;
  return [t.memo, t.orig].some((x) => { const b = nkey(x); return b.length >= 2 && (a === b || a.includes(b) || b.includes(a)); });
}
// 이번 주기(매월: 이번 달 / 매년: 올해)에 결제된 내역
function paidTx(r, today = new Date()) {
  const key = r.cycle === 'year' ? String(today.getFullYear()) : ymd(today).slice(0, 7);
  return db.txs.find((t) => t.date.startsWith(key) && sameName(r, t)) || ((r.done || []).includes(key) ? { auto: true } : null);
}
function nextBill(r, today = new Date()) {
  const t0 = dayOnly(today);
  const y = t0.getFullYear(), m = t0.getMonth();
  const paid = paidTx(r, t0);
  const start = r.start ? new Date(r.start + 'T00:00') : null;
  let d, nextD;
  if (r.cycle === 'year') { d = billDate(r, y, r.month ?? 0); nextD = billDate(r, y + 1, r.month ?? 0); }
  else { d = billDate(r, y, m); nextD = billDate(r, y, m + 1); }
  // 이미 결제됨 / 등록 전 결제일 / 10일 넘게 지난 결제 → 다음 결제일로
  if (paid || (start && d < start) || (t0 - d) / 864e5 > 10) d = nextD;
  const dday = Math.round((d - t0) / 864e5);
  return { date: d, dday, paid: !!paid };
}
const monthly = (r) => (r.cycle === 'year' ? r.amount / 12 : r.amount);
const emojiOf = (r) => r.emoji || catOf(r.type, r.cat).emoji;
const cycleText = (r) => (r.cycle === 'year' ? `매년 ${(r.month ?? 0) + 1}월 ${r.day}일` : `매월 ${r.day}일`);

/* --- 렌더 --- */
function renderFixed() {
  const act = db.recurs.filter((r) => r.active !== false);
  const ended = db.recurs.filter((r) => r.active === false);
  const exp = act.filter((r) => r.type === 'expense'), inc = act.filter((r) => r.type === 'income');
  const mExp = exp.reduce((a, r) => a + monthly(r), 0), mInc = inc.reduce((a, r) => a + monthly(r), 0);
  const paidSum = exp.filter((r) => r.cycle !== 'year' && paidTx(r)).reduce((a, r) => a + r.amount, 0);
  const left = exp.filter((r) => r.cycle !== 'year' && !paidTx(r)).reduce((a, r) => a + r.amount, 0);

  $('#fxSum').innerHTML = `
    <span>매달 나가는 고정 지출</span>
    <b>${won(mExp)}원</b>
    <small>연 ${won(mExp * 12)}원 · ${exp.length}개${mInc ? ` · 고정 수입 <em class="inc">+${won(mInc)}원</em>` : ''}</small>
    ${exp.length ? `<div class="fx-prog"><div><span>이번 달 결제됨</span><b>${won(paidSum)}</b></div><div><span>남은 결제</span><b>${won(left)}</b></div></div>` : ''}`;

  const rows = act.map((r) => ({ r, n: nextBill(r) })).sort((a, b) => a.n.date - b.n.date);
  $('#fxList').innerHTML = rows.length ? rows.map(({ r, n }) => {
    let badge;
    if (n.paid) badge = '<span class="badge ok">✓ 결제됨</span>';
    else if (n.dday < 0) badge = `<span class="badge late">${-n.dday}일 지남</span>`;
    else if (n.dday === 0) badge = '<span class="badge today">오늘</span>';
    else badge = `<span class="badge ${n.dday <= 3 ? 'soon' : ''}">D-${n.dday}</span>`;
    const sub = [cycleText(r), r.pay, r.auto ? '자동 기록' : ''].filter(Boolean).join(' · ');
    return `<button class="fx" data-rid="${r.id}">
      <span class="ic">${esc(emojiOf(r))}</span>
      <span class="mid"><b>${esc(r.memo || catOf(r.type, r.cat).name)}</b><small>${esc(sub)}</small></span>
      <span class="rt"><b class="${r.type === 'income' ? 'inc' : ''}">${r.type === 'income' ? '+' : ''}${won(r.amount)}원</b>${badge}</span>
    </button>`;
  }).join('') : `<div class="empty"><i>📌</i>구독, 월세, 통신비처럼<br>매달 나가는 돈을 등록해보세요</div>`;

  $('#fxEndedBox').hidden = !ended.length;
  $('#fxEndedTitle').textContent = `해지한 항목 ${ended.length}개`;
  $('#fxEnded').innerHTML = ended.map((r) => {
    const total = db.txs.filter((t) => sameName(r, t)).reduce((a, t) => a + t.amount, 0);
    return `<button class="fx ended" data-rid="${r.id}">
      <span class="ic">${esc(emojiOf(r))}</span>
      <span class="mid"><b>${esc(r.memo)}</b><small>${r.endedAt ? r.endedAt.replace(/-/g, '.') + ' 해지' : '해지됨'} · 지금까지 ${won(total)}원</small></span>
      <span class="rt"><b>${won(r.amount)}원</b></span></button>`;
  }).join('');
}

/* --- 추가/수정 시트 --- */
let fx = {};
function drawFxCats() { drawCatPick($('#fxCat'), fx.type, fx.cat, (c) => (fx.cat = c)); }
function drawPresets() {
  $('#fxPresets').hidden = !!fx.id || fx.type !== 'expense';
  $('#fxPresets').innerHTML = FIXED_PRESETS.map((p, i) => `<button data-p="${i}">${p.emoji} ${esc(p.name)}</button>`).join('');
}
function setCycle(c) {
  fx.cycle = c;
  $('#fxCycle').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
  $('#fxMonth').hidden = c !== 'year';
}
function openFixed(r, prefill) {
  const today = new Date();
  fx = r ? { id: r.id, type: r.type, cat: r.cat } : { id: null, type: prefill?.type || 'expense', cat: prefill?.cat || 'hobby' };
  $('#fxTitle').textContent = r ? '고정 항목 수정' : '고정 항목 추가';
  setSeg($('#fxType'), fx.type);
  drawPresets(); drawFxCats();
  $('#fxEmoji').value = r?.emoji || prefill?.emoji || '';
  $('#fxName').value = r?.memo || prefill?.name || '';
  $('#fxAmount').value = r ? won(r.amount) : prefill?.amount ? won(prefill.amount) : '';
  $('#fxMonth').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i + 1}월</option>`).join('');
  $('#fxMonth').value = r?.month ?? today.getMonth();
  setCycle(r?.cycle || 'month');
  $('#fxDay').value = r?.day || prefill?.day || today.getDate();
  $('#fxPay').value = r?.pay || prefill?.pay || '카드';
  $('#fxStart').value = r?.start || prefill?.start || ymd(today);
  $('#fxAuto').checked = !!r?.auto;
  $('#fxDel').hidden = !r;
  $('#fxEnd').hidden = !r;
  $('#fxEnd').textContent = r && r.active === false ? '다시 사용' : '해지';
  openSheet($('#fixedSheet'));
}
$('#fxType').addEventListener('click', (e) => {
  const t = e.target.closest('button')?.dataset.t; if (!t) return;
  fx.type = t; fx.cat = t === 'income' ? 'salary' : 'hobby';
  setSeg($('#fxType'), t); drawPresets(); drawFxCats();
});
$('#fxCycle').addEventListener('click', (e) => { const c = e.target.closest('button')?.dataset.c; if (c) setCycle(c); });
$('#fxPresets').addEventListener('click', (e) => {
  const p = FIXED_PRESETS[e.target.closest('button')?.dataset.p]; if (!p) return;
  $('#fxName').value = p.name; $('#fxEmoji').value = p.emoji; fx.cat = p.cat; drawFxCats();
  $('#fxAmount').focus();
});
fmtInput($('#fxAmount'));
$('#fxAdd').onclick = () => openFixed(null);
document.addEventListener('click', (e) => {
  const b = e.target.closest('.fx[data-rid]');
  if (b) openFixed(db.recurs.find((r) => r.id === b.dataset.rid));
});
$('#fxSave').onclick = () => {
  const memo = $('#fxName').value.trim(); if (!memo) return toast('이름을 입력하세요');
  const amount = parseNum($('#fxAmount').value); if (!amount) return toast('금액을 입력하세요');
  const day = Math.min(31, Math.max(1, Number($('#fxDay').value) || 1));
  const auto = $('#fxAuto').checked;
  const data = {
    type: fx.type, memo, emoji: $('#fxEmoji').value.trim(), amount, cat: fx.cat, cycle: fx.cycle,
    month: Number($('#fxMonth').value), day, pay: $('#fxPay').value, start: $('#fxStart').value || ymd(new Date()), auto,
  };
  const r = fx.id ? db.recurs.find((x) => x.id === fx.id) : null;
  // 자동 기록을 새로 켜면 이번 주기부터 기록 (지난 달은 소급하지 않음)
  const thisMonth = ymd(new Date()).slice(0, 7);
  if (r) {
    if (auto && !r.auto) { data.since = thisMonth; data.done = paidTx(r) ? [r.cycle === 'year' ? thisMonth.slice(0, 4) : thisMonth] : []; }
    Object.assign(r, data);
  } else {
    db.recurs.push({ id: uid(), active: true, since: thisMonth, done: [], ...data });
  }
  save(); applyRecurs(); closeSheets(); render(); toast('저장했어요');
};
$('#fxEnd').onclick = () => {
  const r = db.recurs.find((x) => x.id === fx.id); if (!r) return;
  if (r.active === false) { r.active = true; delete r.endedAt; toast('다시 사용해요'); }
  else { if (!confirm(`"${r.memo}"을(를) 해지할까요? 기록은 남고 결제 예정에서 빠져요.`)) return; r.active = false; r.endedAt = ymd(new Date()); toast('해지했어요'); }
  save(); closeSheets(); render();
};
$('#fxDel').onclick = () => {
  if (!confirm('고정 항목을 삭제할까요? (이미 기록된 내역은 남아요)')) return;
  db.recurs = db.recurs.filter((r) => r.id !== fx.id); save(); closeSheets(); render();
};

/* --- 캡처 인식과 연결 (ocr.js에서 사용) --- */
function findFixed(item) {
  return db.recurs.find((r) => r.active !== false && sameName(r, { type: item.type, memo: item.title, orig: item.orig }));
}
function presetOf(name) {
  const k = nkey(name);
  return FIXED_PRESETS.find((p) => { const pk = nkey(p.name); return k.includes(pk) || (k.length >= 2 && pk.includes(k)); });
}
function isPresetFixed(name) {
  const k = nkey(name);
  return k.length >= 2 && FIXED_PRESETS.some((p) => { const pk = nkey(p.name); return k.includes(pk) || pk.includes(k); }) && !/월세|관리비|통신비/.test(name);
}
