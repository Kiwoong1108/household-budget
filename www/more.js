'use strict';
/* ===== 연간 통계 · 달력 요약 · 예비비 · 카테고리/예비비 기억 토글 ===== */

/* ---------- 공통 ---------- */
const isReserveTx = (t) => t.type === 'expense' && !!t.reserve && (db.reserves || []).some((r) => r.id === t.reserve);
const reserveMonthly = () => (db.reserveOn === false ? 0 : (db.reserves || []).reduce((a, r) => a + r.amount, 0) / 12);
const savedIn = (prefix) => (db.goals || []).reduce((a, g) => a + (g.logs || []).filter((l) => l.date.startsWith(prefix)).reduce((b, l) => b + l.amount, 0), 0);
const short = (n) => (n >= 10000 ? (n / 10000).toFixed(n >= 100000 ? 0 : 1) + '만' : won(n));
// 결제수단 이름 (캡처에서 저장한 카드/계좌 이름, 없으면 결제수단)
function viaName(t) {
  if (t.via) return t.via.replace(/^내\s*/, '').replace(/\s*\(일반\)$/, '');
  return t.pay || '기타';
}

/* ---------- 통계: 월간/연간 ---------- */
$('#periodSeg').addEventListener('click', (e) => {
  const p = e.target.closest('button')?.dataset.p; if (!p || p === view.period) return;
  view.period = p;
  $('#periodSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
  render();
});
function renderYear() {
  const Y = String(view.y);
  const txs = db.txs.filter((t) => t.date.startsWith(Y));
  const inc = txs.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const expL = txs.filter((t) => t.type === 'expense');
  const exp = expL.reduce((a, t) => a + t.amount, 0);
  const sav = savedIn(Y);
  const rate = inc ? Math.round((sav / inc) * 100) : 0;

  // 12개월
  const months = Array.from({ length: 12 }, (_, m) => {
    const k = `${Y}-${pad(m + 1)}`;
    const ts = txs.filter((t) => t.date.startsWith(k));
    return { m, inc: ts.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0), exp: ts.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0), sav: savedIn(k) };
  });
  const max = Math.max(1, ...months.map((x) => Math.max(x.inc, x.exp, x.sav)));
  const now = new Date();

  // 카테고리별
  const cs = {};
  expL.forEach((t) => (cs[t.cat] = (cs[t.cat] || 0) + t.amount));
  const cats = Object.entries(cs).sort((a, b) => b[1] - a[1]);
  const cmax = Math.max(1, ...cats.map((c) => c[1]));

  // 결제수단별
  const vs = {};
  expL.forEach((t) => { const k = viaName(t); vs[k] = (vs[k] || 0) + t.amount; });
  let vias = Object.entries(vs).sort((a, b) => b[1] - a[1]);
  if (vias.length > 6) { const rest = vias.slice(5).reduce((a, v) => a + v[1], 0); vias = [...vias.slice(0, 5), ['그 외', rest]]; }
  const R = 70, C = 2 * Math.PI * R; let off = 0;
  const donut = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="var(--card2)" stroke-width="22"/>` + vias.map(([, v], i) => {
    const len = (v / exp) * C; const s = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${COLORS[i % COLORS.length]}" stroke-width="22" stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-off}"/>`; off += len; return s;
  }).join('');

  $('#yearView').innerHTML = `
    <div class="yr-sum">
      <div><span>총수입</span><b class="inc">${won(inc)}</b></div>
      <div><span>총지출</span><b class="exp">${won(exp)}</b></div>
      <div><span>총저축</span><b class="sav">${won(sav)}</b></div>
      <div><span>저축률</span><b>${rate}%</b><small>저축 ÷ 수입</small></div>
    </div>
    <h3 class="sub">월별 수입 · 지출 · 저축 <small class="lg"><i class="inc">■</i>수입 <i class="exp">■</i>지출 <i class="sav">■</i>저축</small></h3>
    <div class="yr-bars">${months.map((x) => `<button class="col ${view.y === now.getFullYear() && x.m === now.getMonth() ? 'cur' : ''}" data-m="${x.m}">
      <div class="bars"><i style="height:${(x.inc / max) * 100}%;background:var(--inc)"></i><i style="height:${(x.exp / max) * 100}%;background:var(--exp)"></i><i style="height:${(Math.max(0, x.sav) / max) * 100}%;background:#3ecf8e"></i></div>
      <small>${x.m + 1}</small></button>`).join('')}</div>
    <p class="hint yr-hint">막대를 누르면 그 달 통계로 이동해요</p>
    <h3 class="sub">카테고리별 연간 지출</h3>
    <div class="yr-cats">${cats.length ? cats.map(([id, v], i) => { const c = catOf('expense', id); return `<div class="yc"><span class="nm">${esc(c.emoji)} ${esc(c.name)}</span><div class="hb"><i style="width:${(v / cmax) * 100}%;background:${COLORS[i % COLORS.length]}"></i></div><b>${won(v)}</b></div>`; }).join('') : '<div class="empty" style="padding:16px 0">지출 기록이 없어요</div>'}</div>
    <h3 class="sub">결제수단별</h3>
    ${vias.length ? `<div class="yr-via"><svg viewBox="0 0 180 180">${donut}</svg><div>${vias.map(([k, v], i) => `<div class="vr"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span><span class="nm">${esc(k)}</span><span class="pc">${Math.round((v / exp) * 100)}%</span><b>${won(v)}</b></div>`).join('')}</div></div>
      <p class="hint">카드·계좌 이름은 캡처로 추가한 내역부터 저장돼요</p>` : '<div class="empty" style="padding:16px 0">지출 기록이 없어요</div>'}`;
}
$('#yearView').addEventListener('click', (e) => {
  const b = e.target.closest('.yr-bars .col'); if (!b) return;
  view.m = Number(b.dataset.m); view.period = 'month';
  $('#periodSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.p === 'month'));
  render();
});

/* ---------- 달력 요약 ---------- */
function renderCalSum() {
  const l = monthTxs();
  const inc = l.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const exp = l.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
  const sav = savedIn(monthKey());
  $('#calSum').innerHTML = `<div><span>수입</span><b class="inc">${won(inc)}</b></div><div><span>지출</span><b class="exp">${won(exp)}</b></div><div><span>저축</span><b class="sav">${won(sav)}</b></div>`;
}

/* ---------- 예비비 (고정 탭) ---------- */
const RV_PRESETS = [
  { name: '경조사', emoji: '🎁' }, { name: '명절', emoji: '🧧' }, { name: '병원·의료', emoji: '💊' },
  { name: '여행', emoji: '✈️' }, { name: '생일·선물', emoji: '🎂' }, { name: '전자기기', emoji: '💻' }, { name: '보험·세금', emoji: '📄' },
];
function rvUsed(r, year) {
  return db.txs.filter((t) => t.reserve === r.id && t.date.startsWith(String(year))).reduce((a, t) => a + t.amount, 0);
}
function renderReserves() {
  const y = new Date().getFullYear();
  const rs = db.reserves || [];
  $('#rvYear').textContent = `${y}년`;
  const monthly = (db.reserves || []).reduce((a, r) => a + r.amount, 0) / 12;
  $('#rvList').innerHTML = (rs.length ? rs.map((r) => {
    const used = rvUsed(r, y), left = r.amount - used, pct = r.amount ? used / r.amount : 0;
    return `<button class="rv" data-rvid="${r.id}"><div class="g-top"><span class="ic">${esc(r.emoji || '🧧')}</span>
      <div class="mid"><b>${esc(r.name)}</b><small>${left >= 0 ? `${won(left)}원 남음` : `${won(-left)}원 초과`}</small></div>
      <span class="rv-amt">${won(used)} / ${won(r.amount)}</span></div>
      <div class="bar"><i class="${pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : ''}" style="width:${Math.min(100, pct * 100)}%"></i></div></button>`;
  }).join('') : '<div class="goal-empty">경조사, 명절처럼 가끔 크게 나가는 돈을 미리 잡아두세요 🧧</div>')
  + (rs.length ? `<div class="name-toggle rv-on">
      <label class="switch sm"><input type="checkbox" id="rvOn" ${db.reserveOn === false ? '' : 'checked'}><span></span></label>
      <div><b>매달 ${won(Math.round(monthly))}원씩 떼어두기</b><small>하루 예산에서 미리 빼둬요 (예비비 지출은 하루 예산에서 제외)</small></div></div>` : '');
}
let rvEdit = null;
function openReserve(r) {
  rvEdit = r ? r.id : null;
  $('#rvTitle').textContent = r ? '예비비 수정' : '예비비 항목 추가';
  $('#rvPresets').hidden = !!r;
  $('#rvPresets').innerHTML = RV_PRESETS.map((p, i) => `<button data-p="${i}">${p.emoji} ${p.name}</button>`).join('');
  $('#rvEmoji').value = r?.emoji || ''; $('#rvName').value = r?.name || '';
  $('#rvAmount').value = r ? won(r.amount) : ''; $('#rvDel').hidden = !r;
  openSheet($('#reserveSheet'));
}
fmtInput($('#rvAmount'));
$('#rvPresets').addEventListener('click', (e) => {
  const p = RV_PRESETS[e.target.closest('button')?.dataset.p]; if (!p) return;
  $('#rvName').value = p.name; $('#rvEmoji').value = p.emoji; $('#rvAmount').focus();
});
$('#rvAdd').onclick = () => openReserve(null);
$('#rvList').addEventListener('click', (e) => {
  const b = e.target.closest('.rv'); if (b) openReserve(db.reserves.find((r) => r.id === b.dataset.rvid));
});
$('#rvList').addEventListener('change', (e) => {
  if (e.target.id === 'rvOn') { db.reserveOn = e.target.checked; save(); render(); }
});
$('#rvSave').onclick = () => {
  const name = $('#rvName').value.trim(); if (!name) return toast('이름을 입력하세요');
  const amount = parseNum($('#rvAmount').value); if (!amount) return toast('1년 금액을 입력하세요');
  db.reserves ||= [];
  const data = { name, emoji: $('#rvEmoji').value.trim(), amount };
  if (rvEdit) Object.assign(db.reserves.find((r) => r.id === rvEdit), data);
  else db.reserves.push({ id: uid(), ...data });
  save(); closeSheets(); render(); toast('저장했어요');
};
$('#rvDel').onclick = () => {
  if (!confirm('이 예비비 항목을 삭제할까요? 연결된 지출은 일반 지출로 돌아가요.')) return;
  db.reserves = db.reserves.filter((r) => r.id !== rvEdit);
  db.txs.forEach((t) => { if (t.reserve === rvEdit) delete t.reserve; });
  Object.keys(db.rvLearn || {}).forEach((k) => { if (db.rvLearn[k] === rvEdit) delete db.rvLearn[k]; });
  save(); closeSheets(); render();
};
const _renderFixed2 = renderFixed;
renderFixed = function () { _renderFixed2(); renderReserves(); };

/* ---------- 내역 수정: 카테고리 / 예비비 기억 토글 ---------- */
const editName = () => ($('#memoInput').value.trim() || edit.orig || '');
function updateCatToggle() {
  const name = editName();
  const show = !!edit.id && !!name && edit.cat0 && edit.cat !== edit.cat0;
  $('#catToggle').hidden = !show;
  if (show) { const c = catOf(edit.type, edit.cat); $('#catToggleText').textContent = `다음에도 "${name}"은(는) ${c.emoji} ${c.name}(으)로`; }
}
$('#catRemember').addEventListener('change', (e) => (edit.catRemember = e.target.checked));
function renderRvPick() {
  const rs = db.reserves || [];
  const show = edit.type === 'expense' && rs.length;
  $('#rvPick').hidden = !show;
  if (show) {
    $('#rvSelect').innerHTML = `<option value="">안 씀</option>` + rs.map((r) => `<option value="${r.id}">${esc(r.emoji || '🧧')} ${esc(r.name)}</option>`).join('');
    $('#rvSelect').value = rs.some((r) => r.id === edit.rv0) ? edit.rv0 : '';
  }
  updateRvToggle();
}
function updateRvToggle() {
  const v = $('#rvPick').hidden ? edit.rv0 : $('#rvSelect').value;
  const name = editName();
  const show = !$('#rvPick').hidden && !!name && v !== (edit.rv0 || '');
  $('#rvToggle').hidden = !show;
  if (show) {
    const r = (db.reserves || []).find((x) => x.id === v);
    $('#rvToggleText').textContent = r ? `다음에도 "${name}"은(는) 예비비 ${r.emoji || '🧧'} ${r.name}(으)로` : `다음부터 "${name}"은(는) 예비비로 처리 안 함`;
  }
}
$('#rvSelect').addEventListener('change', updateRvToggle);
$('#rvRemember').addEventListener('change', (e) => (edit.rvRemember = e.target.checked));

// 저장할 때: 토글이 켜져 있으면 다음 캡처부터 적용 (+ 기존 같은 이름 내역도 바꿀지 물어봄)
function rememberChoices(tx, rv) {
  const key = nkey(tx.orig || tx.memo);
  if (!key) return;
  if (!$('#catToggle').hidden && edit.catRemember) {
    db.learned ||= {}; db.learned[key] = tx.cat;
    const others = db.txs.filter((t) => t.id !== tx.id && t.type === tx.type && nkey(t.orig || t.memo) === key && t.cat !== tx.cat);
    const c = catOf(tx.type, tx.cat);
    if (others.length && confirm(`기존 "${tx.memo}" 내역 ${others.length}건도 ${c.name}(으)로 바꿀까요?`)) others.forEach((t) => (t.cat = tx.cat));
  }
  if (!$('#rvToggle').hidden && edit.rvRemember) {
    db.rvLearn ||= {};
    if (rv) db.rvLearn[key] = rv; else delete db.rvLearn[key];
  }
}
