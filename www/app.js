'use strict';
/* ===== 저장소 ===== */
const KEY = 'gagyebu_v1';
const DEFAULT_CATS = {
  expense: [
    { id: 'food', name: '식비', emoji: '🍚' }, { id: 'cafe', name: '카페', emoji: '☕' },
    { id: 'trans', name: '교통', emoji: '🚌' }, { id: 'shop', name: '쇼핑', emoji: '🛍️' },
    { id: 'life', name: '생활', emoji: '🧻' }, { id: 'house', name: '주거', emoji: '🏠' },
    { id: 'phone', name: '통신', emoji: '📱' }, { id: 'hobby', name: '문화', emoji: '🎮' },
    { id: 'health', name: '의료', emoji: '💊' }, { id: 'send', name: '송금', emoji: '💸' },
    { id: 'etc', name: '기타', emoji: '📦' },
  ],
  income: [
    { id: 'salary', name: '월급', emoji: '💰' }, { id: 'allow', name: '용돈', emoji: '🎁' },
    { id: 'parttime', name: '알바', emoji: '💼' }, { id: 'bonus', name: '부수입', emoji: '✨' },
    { id: 'ietc', name: '기타', emoji: '📦' },
  ],
};
const COLORS = ['#7c6cff', '#ff6b6b', '#4c9dff', '#ffb547', '#3ecf8e', '#ff7ac6', '#33c5d6', '#b48cff', '#ff9466', '#9aa3b5', '#c8d64a', '#6be0b0'];

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.txs) return Object.assign({ budget: 0, recurs: [], cats: structuredClone(DEFAULT_CATS) }, d);
  } catch (e) {}
  return { txs: [], budget: 0, recurs: [], cats: structuredClone(DEFAULT_CATS) };
}
/* 네이티브(앱) 환경이면 Capacitor 플러그인 사용 */
const CAP = window.Capacitor;
const NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
const P = NATIVE ? CAP.Plugins : {};
let db = load();
const save = () => {
  const json = JSON.stringify(db);
  try { localStorage.setItem(KEY, json); } catch (e) { toast('저장 공간이 부족해요'); }
  if (NATIVE && P.Preferences) P.Preferences.set({ key: KEY, value: json }).catch(() => {});
};
async function loadNative() {
  if (!NATIVE || !P.Preferences) return;
  try {
    const { value } = await P.Preferences.get({ key: KEY });
    const d = value && JSON.parse(value);
    if (d && d.txs) db = Object.assign({ budget: 0, recurs: [], cats: structuredClone(DEFAULT_CATS) }, d);
    else if (db.txs.length) save(); // 기존 localStorage 데이터를 네이티브 저장소로 이전
  } catch (e) {}
}
const haptic = (style = 'LIGHT') => { if (NATIVE && P.Haptics) P.Haptics.impact({ style }).catch(() => {}); };

/* ===== 유틸 ===== */
const $ = (s) => document.querySelector(s);
const won = (n) => Math.round(n).toLocaleString('ko-KR');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseNum = (s) => Number(String(s).replace(/[^\d]/g, '')) || 0;
const nkey = (s) => String(s || '').replace(/[\s\-_.·]/g, '').toLowerCase(); // 이름 비교용 (parser.js norm과 동일)
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function catOf(type, id) {
  return db.cats[type].find((c) => c.id === id) || { id, name: '기타', emoji: '📦' };
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 1800);
}
function fmtInput(el) {
  el.addEventListener('input', () => {
    const n = parseNum(el.value);
    el.value = n ? n.toLocaleString('ko-KR') : '';
  });
}

/* ===== 상태 ===== */
const now = new Date();
let view = { period: 'month', y: now.getFullYear(), m: now.getMonth(), tab: 'list', statType: 'expense', catType: 'expense', selDay: null, q: '' };
const monthKey = () => `${view.y}-${pad(view.m + 1)}`;
const monthTxs = () => db.txs.filter((t) => t.date.startsWith(monthKey()));

/* ===== 고정 항목 자동 기록 (자동 기록 토글이 켜진 것만) ===== */
function applyRecurs() {
  const today = new Date();
  let added = 0;
  db.recurs.forEach((r) => {
    if (!r.auto || r.active === false) return;
    let [y, m] = (r.since || ymd(today).slice(0, 7)).split('-').map(Number);
    m -= 1;
    while (y < today.getFullYear() || (y === today.getFullYear() && m <= today.getMonth())) {
      if (r.cycle !== 'year' || m === (r.month ?? 0)) {
        const key = r.cycle === 'year' ? String(y) : `${y}-${pad(m + 1)}`;
        const day = Math.min(r.day, new Date(y, m + 1, 0).getDate());
        const date = `${y}-${pad(m + 1)}-${pad(day)}`;
        if (new Date(y, m, day) <= today && !(r.done || []).includes(key)) {
          db.txs.push({ id: uid(), ts: Date.now(), type: r.type, amount: r.amount, cat: r.cat, date, memo: r.memo, pay: r.pay || '자동', recur: r.id });
          r.done = [...(r.done || []), key];
          added++;
        }
      }
      m++; if (m > 11) { m = 0; y++; }
    }
  });
  if (added) { save(); toast(`고정 항목 ${added}건 자동 기록`); }
}

/* ===== 렌더: 내역 ===== */
function renderHeader() {
  const n = new Date();
  const yearMode = view.tab === 'stats' && view.period === 'year';
  $('#monthLabel').textContent = yearMode ? `${view.y}년` : `${view.y}년 ${view.m + 1}월`;
  $('#monthPick').value = monthKey();
  $('#monthPick').disabled = yearMode;
  document.querySelector('.month-title .caret').hidden = yearMode;
  $('#thisMonth').hidden = yearMode ? view.y === n.getFullYear() : view.y === n.getFullYear() && view.m === n.getMonth();
  $('#thisMonth').textContent = yearMode ? '올해로' : '이번 달로';
}
function txRow(t) {
  const c = catOf(t.type, t.cat);
  const sign = t.type === 'income' ? '+' : '-';
  let sub = t.memo ? esc(t.pay || '') : esc(t.pay || '');
  if (t.spread && !t.settle) sub = `<span class="sp-chip">${spreadLabel(t)}</span>`;
  if (t.settle) {
    const s = t.settle;
    sub = s.status === 'pending'
      ? `<span class="st-chip pend">🤝 정산 중 · 받을 돈 ${won(Settle.owed(s))}</span>`
      : `<span class="st-chip">🤝 ${s.people}명 정산 · 총 ${won(s.total)}</span>`;
  }
  return `<button class="tx" data-id="${t.id}">
    <span class="ic">${esc(c.emoji)}</span>
    <span class="mid"><b>${esc(t.memo || c.name)}</b><small>${t.memo && !t.settle ? esc(c.name) + ' · ' : ''}${sub}</small></span>
    <span class="amt ${t.type === 'income' ? 'inc' : ''}">${sign}${won(t.amount)}원</span></button>`;
}
function groupHTML(list) {
  const by = {};
  list.forEach((t) => (by[t.date] ||= []).push(t));
  return Object.keys(by).sort().reverse().map((d) => {
    const items = by[d];
    const dt = new Date(d + 'T00:00');
    const inc = items.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
    const exp = items.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
    return `<div class="day-group"><div class="day-head"><span>${dt.getDate()}일 ${WEEK[dt.getDay()]}요일</span>
      <span>${inc ? `<span class="inc">+${won(inc)}</span> ` : ''}${exp ? `-${won(exp)}` : ''}</span></div>
      ${items.sort((a, b) => (b.ts || 0) - (a.ts || 0)).map(txRow).join('')}</div>`;
  }).join('');
}
function renderList() {
  renderToday();
  const pend = db.txs.filter((t) => t.settle?.status === 'pending');
  $('#owedChip').hidden = !pend.length;
  if (pend.length) $('#owedChip').innerHTML = `🤝 받을 돈 <b>${won(pend.reduce((a, t) => a + Settle.owed(t.settle), 0))}원</b> · 정산 중 ${pend.length}건`;
  const list = monthTxs();
  const inc = list.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const exp = list.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
  $('#sumInc').textContent = won(inc);
  $('#sumExp').textContent = won(exp);
  $('#sumBal').textContent = (inc - exp >= 0 ? '' : '-') + won(Math.abs(inc - exp));

  const bb = $('#budgetBox');
  if (db.budget > 0) {
    bb.hidden = false;
    const pct = Math.min(100, (exp / db.budget) * 100);
    $('#budgetLabel').textContent = `예산 ${won(db.budget)}원 중 ${Math.round((exp / db.budget) * 100)}%`;
    const left = db.budget - exp;
    $('#budgetLeft').textContent = left >= 0 ? `${won(left)}원 남음` : `${won(-left)}원 초과`;
    const f = $('#budgetFill'); f.style.width = pct + '%'; f.classList.toggle('over', left < 0);
  } else bb.hidden = true;

  const q = view.q.trim().toLowerCase();
  const filtered = q ? list.filter((t) => (t.memo || '').toLowerCase().includes(q) || catOf(t.type, t.cat).name.toLowerCase().includes(q)) : list;
  $('#txList').innerHTML = filtered.length ? groupHTML(filtered)
    : `<div class="empty"><i>🪙</i>${q ? '검색 결과가 없어요' : '아직 내역이 없어요<br>+ 버튼으로 기록해보세요'}</div>`;
}

/* ===== 렌더: 달력 ===== */
function renderCal() {
  const first = new Date(view.y, view.m, 1);
  const last = new Date(view.y, view.m + 1, 0).getDate();
  const list = monthTxs();
  const todayStr = ymd(new Date());
  const noSpendSet = new Set(noSpendDays(view.y, view.m));
  let html = '';
  for (let i = 0; i < first.getDay(); i++) html += '<div class="cal-cell other"></div>';
  for (let d = 1; d <= last; d++) {
    const ds = `${monthKey()}-${pad(d)}`;
    const items = list.filter((t) => t.date === ds);
    const inc = items.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
    const fx = items.filter((t) => t.type === 'expense' && isFixedTx(t)).reduce((a, t) => a + t.amount, 0);
    const exp = items.filter((t) => t.type === 'expense' && !isFixedTx(t)).reduce((a, t) => a + t.amount, 0);
    const short = (n) => (n >= 10000 ? (n / 10000).toFixed(n >= 100000 ? 0 : 1) + '만' : won(n));
    let sp;
    const sprout = noSpendSet.has(ds) ? '<em class="sprout">🌱</em>' : '';
    html += `<button class="cal-cell ${ds === todayStr ? 'today' : ''} ${view.selDay === ds ? 'sel' : ''}" data-d="${ds}">
      <span class="d">${d}</span>${sprout}${inc ? `<small class="inc">+${short(inc)}</small>` : ''}${exp ? `<small class="exp">-${short(exp)}</small>` : ''}${fx ? `<small class="fx-c">-${short(fx)}</small>` : ''}${(sp = daySpreadShare(ds)) ? `<small class="spr">📅-${short(sp)}</small>` : ''}</button>`;
  }
  $('#calGrid').innerHTML = html;
  renderCalSum();
  const sel = view.selDay && view.selDay.startsWith(monthKey()) ? list.filter((t) => t.date === view.selDay) : [];
  $('#calDayList').innerHTML = view.selDay && view.selDay.startsWith(monthKey())
    ? (sel.length ? groupHTML(sel) : `<div class="empty" style="padding:24px 0">이 날은 내역이 없어요</div>`) : '';
}

/* ===== 렌더: 통계 ===== */
function renderStats() {
  const yearMode = view.period === 'year';
  $('#yearView').hidden = !yearMode; $('#monthView').hidden = yearMode;
  if (yearMode) return renderYear();
  const type = view.statType;
  const list = monthTxs().filter((t) => t.type === type);
  const total = list.reduce((a, t) => a + t.amount, 0);
  const sums = {};
  list.forEach((t) => (sums[t.cat] = (sums[t.cat] || 0) + t.amount));
  const cb = type === 'expense' ? db.catBudgets || {} : {};
  const bsum = {}; // 예산 비교용: 예비비 지출 제외
  list.forEach((t) => { if (!isReserveTx(t)) bsum[t.cat] = (bsum[t.cat] || 0) + t.amount; });
  Object.keys(cb).forEach((id) => { if (cb[id] && !(id in sums) && db.cats.expense.some((c) => c.id === id)) sums[id] = 0; });
  const rows = Object.entries(sums).sort((a, b) => b[1] - a[1]);
  $('#donutTitle').textContent = type === 'expense' ? '총 지출' : '총 수입';
  $('#donutTotal').textContent = won(total) + '원';

  const R = 80, C = 2 * Math.PI * R;
  let off = 0, svg = `<circle cx="100" cy="100" r="${R}" fill="none" stroke="var(--card2)" stroke-width="26"/>`;
  rows.forEach(([, v], i) => {
    if (!v) return;
    const len = (v / total) * C;
    svg += `<circle cx="100" cy="100" r="${R}" fill="none" stroke="${COLORS[i % COLORS.length]}" stroke-width="26"
      stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-off}"/>`;
    off += len;
  });
  $('#donut').innerHTML = svg;
  $('#catRank').innerHTML = rows.length ? rows.map(([id, v], i) => {
    const c = catOf(type, id);
    const b = cb[id];
    let bar = '';
    if (b) {
      const bv = bsum[id] || 0;
      const r = bv / b, cls = r > 1 ? 'over' : r >= 0.8 ? 'warn' : '';
      bar = `<div class="cb"><div class="bar"><i class="${cls}" style="width:${Math.min(100, r * 100)}%"></i></div>
        <small class="${cls}">${won(bv)} / ${won(b)} · ${r > 1 ? won(bv - b) + '원 초과' : won(b - bv) + '원 남음'}</small></div>`;
    }
    return `<div class="rank ${type === 'expense' ? 'tap' : ''}" data-cat="${id}"><div class="rank-top"><span class="dot" style="background:${v ? COLORS[i % COLORS.length] : 'var(--line)'}"></span>
      <span class="nm">${esc(c.emoji)} ${esc(c.name)}</span><span class="pc">${total ? Math.round((v / total) * 100) : 0}%</span>
      <span class="vl">${won(v)}원</span></div>${bar}</div>`;
  }).join('') : `<div class="empty" style="padding:20px 0">이번 달 ${type === 'expense' ? '지출' : '수입'} 내역이 없어요</div>`;

  $('#expExtras').hidden = type !== 'expense';
  if (type === 'expense') { renderNoSpend(); renderTopPlaces(); }

  // 6개월 추이
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(view.y, view.m - i, 1);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const ts = db.txs.filter((t) => t.date.startsWith(k));
    months.push({ label: d.getMonth() + 1 + '월', cur: i === 0,
      inc: ts.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0),
      exp: ts.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0) });
  }
  const max = Math.max(1, ...months.map((m) => Math.max(m.inc, m.exp)));
  $('#trend').innerHTML = months.map((m) => `<div class="col ${m.cur ? 'cur' : ''}"><div class="bars">
    <i style="height:${(m.inc / max) * 100}%;background:var(--inc)"></i><i style="height:${(m.exp / max) * 100}%;background:var(--exp)"></i>
    </div><small>${m.label}</small></div>`).join('');
}

/* ===== 렌더: 설정 ===== */
function renderSettings() {
  $('#budgetInput').value = db.budget ? won(db.budget) : '';
  const al = Object.entries(db.aliases || {});
  $('#aliasList').innerHTML = al.length
    ? al.map(([k, v]) => `<div class="alias"><span class="from">${esc(origName(k))}</span><span class="arr">→</span><b>${esc(v)}</b><button data-alias="${esc(k)}" aria-label="삭제">×</button></div>`).join('')
    : '<p class="hint" style="margin:0">캡처로 추가한 내역의 이름을 바꿀 때 "다음에도" 토글을 켜면 여기에 쌓여요.</p>';
  const t = view.catType;
  $('#catChips').innerHTML = db.cats[t].map((c) =>
    `<span class="chip">${esc(c.emoji)} ${esc(c.name)}<button data-del="${c.id}" aria-label="삭제">×</button></span>`).join('');
}

function render() {
  renderHeader();
  if (view.tab === 'list') renderList();
  if (view.tab === 'cal') renderCal();
  if (view.tab === 'stats') renderStats();
  if (view.tab === 'fixed') renderFixed();
  if (view.tab === 'set') renderSettings();
  $('#fab').style.display = view.tab === 'set' ? 'none' : '';
  $('.top').style.visibility = view.tab === 'set' || view.tab === 'fixed' ? 'hidden' : '';
}

/* ===== 탭 / 월 이동 ===== */
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
  view.tab = b.dataset.tab;
  document.querySelectorAll('.tabbar button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + view.tab));
  window.scrollTo(0, 0); render();
}));
function shiftMonth(d) {
  if (view.tab === 'stats' && view.period === 'year') { view.y += d; render(); return; }
  view.m += d;
  if (view.m < 0) { view.m = 11; view.y--; } if (view.m > 11) { view.m = 0; view.y++; }
  view.selDay = null; render();
}
$('#prevMonth').onclick = () => shiftMonth(-1);
$('#nextMonth').onclick = () => shiftMonth(1);
// 제목 누르면 월 선택
$('#monthPick').addEventListener('click', (e) => { try { e.target.showPicker(); } catch (err) {} });
$('#monthPick').addEventListener('change', (e) => {
  const v = e.target.value; if (!v) return;
  const [y, m] = v.split('-').map(Number);
  view.y = y; view.m = m - 1; view.selDay = null; render();
});
$('#thisMonth').onclick = () => { const n = new Date(); view.y = n.getFullYear(); view.m = n.getMonth(); view.selDay = null; render(); };
// PC: ← → 방향키로 월 이동 (입력 중이거나 창이 열려 있을 땐 무시)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '') || document.querySelector('.sheet.on')) return;
  if (view.tab === 'set' || view.tab === 'fixed') return;
  shiftMonth(e.key === 'ArrowLeft' ? -1 : 1);
});
// 좌우 스와이프로 월 이동
let sx = null, sy = null;
$('main').addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
$('main').addEventListener('touchend', (e) => {
  if (sx === null || view.tab === 'set' || view.tab === 'fixed') return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1);
  sx = null;
}, { passive: true });
// 통계: 지출/수입 전환
$('#statSeg').addEventListener('click', (e) => {
  const t = e.target.closest('button')?.dataset.t; if (!t || t === view.statType) return;
  view.statType = t; setSeg($('#statSeg'), t); renderStats();
});
$('#searchInput').addEventListener('input', (e) => { view.q = e.target.value; renderList(); });

/* ===== 입력 시트 ===== */
let edit = { id: null, type: 'expense', cat: null };
function openSheet(el) { $('#sheetBg').classList.add('on'); el.classList.add('on'); }
function closeSheets() { $('#sheetBg').classList.remove('on'); document.querySelectorAll('.sheet').forEach((s) => s.classList.remove('on')); }
$('#sheetBg').onclick = closeSheets;

function drawCatPick(box, type, selected, onPick) {
  box.innerHTML = db.cats[type].map((c) => `<button data-c="${c.id}" class="${c.id === selected ? 'on' : ''}"><i>${esc(c.emoji)}</i>${esc(c.name)}</button>`).join('');
  box.querySelectorAll('button').forEach((b) => b.onclick = () => {
    box.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(b.dataset.c);
  });
}
function setSeg(seg, type) { seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === type)); }

function openTx(tx, presetDate) {
  edit = tx ? { id: tx.id, type: tx.type, cat: tx.cat } : { id: null, type: 'expense', cat: db.cats.expense[0]?.id };
  // 캡처로 들어온 내역은 원래 인식된 이름(orig)을 기준으로 이름 바꾸기를 기억할 수 있음
  edit.orig = tx && tx.src === 'ocr' ? tx.orig || tx.memo || '' : '';
  edit.remember = true; // 이름을 바꾸면 기본으로 기억
  edit.cat0 = tx ? tx.cat : null; edit.catRemember = true;
  edit.rv0 = tx?.reserve || ''; edit.rvRemember = true;
  setSeg($('#typeSeg'), edit.type);
  drawCatPick($('#catPick'), edit.type, edit.cat, (c) => { edit.cat = c; updateCatToggle(); });
  $('#amountInput').value = tx ? won(tx.amount) : '';
  $('#amountInput').disabled = false;
  const td = ymd(new Date());
  $('#dateInput').value = tx ? tx.date : presetDate || (monthKey() === td.slice(0, 7) ? td : `${monthKey()}-01`);
  $('#payInput').value = tx && tx.pay !== '자동' ? tx.pay : '카드';
  $('#memoInput').value = tx ? tx.memo || '' : '';
  $('#delTx').hidden = !tx;
  renderSettleBox(tx);
  $('#memoRemember').checked = edit.remember;
  updateMemoToggle();
  $('#catRemember').checked = true; $('#rvRemember').checked = true;
  updateCatToggle(); renderRvPick(); renderSpreadBox(tx);
  openSheet($('#sheet'));
  if (!tx) setTimeout(() => $('#amountInput').focus(), 300);
}
$('#typeSeg').addEventListener('click', (e) => {
  const t = e.target.closest('button')?.dataset.t; if (!t) return;
  edit.type = t; edit.cat = db.cats[t][0]?.id; setSeg($('#typeSeg'), t);
  drawCatPick($('#catPick'), t, edit.cat, (c) => { edit.cat = c; updateCatToggle(); });
  updateCatToggle(); renderRvPick(); $('#spreadBox').hidden = t !== 'expense';
});
/* 정산 정보 (내역 수정 화면) */
function renderSettleBox(tx) {
  const box = $('#settleBox');
  if (!tx || tx.type !== 'expense') { box.hidden = true; return; }
  box.hidden = false;
  const s = tx.settle;
  if (!s) {
    box.innerHTML = `<button class="btn ghost-s full" id="stSplit">🤝 N분의 1로 나누기 (총무였어요)</button>`;
    return;
  }
  const rec = s.received.map((r) => `<div class="st-r"><span>${esc(r.name || '입금')}</span><small>${r.date.slice(5).replace('-', '/')}</small><b>+${won(r.amount)}</b></div>`).join('');
  box.innerHTML = `<div class="st-box">
    <div class="st-h"><b>🤝 ${s.manual ? `N빵 정산 · ${s.people}명` : `${s.people}명 정산`}</b><span>${s.status === 'pending' ? `받을 돈 ${won(Settle.owed(s))}원` : '정산 완료'}</span></div>
    <div class="st-r tot"><span>총 결제${(s.parts || []).length ? ` (${s.parts.length + 1}건)` : ''}</span><b>${won(s.total)}</b></div>
    ${(s.parts || []).map((p) => `<div class="st-r"><span class="muted">└ ${esc(p.memo || '지출')}</span><small>${p.date.slice(5).replace('-', '/')}</small><b class="muted">${won(p.amount)}</b></div>`).join('')}
    ${rec}
    ${s.status === 'pending' ? `<div class="st-r"><span>${s.manual ? '아직 안 받은 돈' : `아직 안 보냄 ${s.people - 1 - s.received.length}명`}</span><b class="muted">${won(Settle.owed(s))}</b></div>` : ''}
    <div class="st-r me"><span>내가 낸 돈</span><b>${won(Settle.cost(s))}</b></div>
    <div class="row">${s.status === 'pending' ? '<button class="btn ghost-s" id="stClose">남은 돈 안 받기 (완료)</button>' : ''}<button class="btn ghost-s" id="stUndo">정산 풀기</button></div>
  </div>`;
  // 정산 중이면 금액은 자동 계산이라 직접 수정 막기
  $('#amountInput').disabled = true;
}
$('#settleBox').addEventListener('click', (e) => {
  const tx = db.txs.find((t) => t.id === edit.id); if (!tx) return;
  if (e.target.id === 'stSplit') {
    const n = Number(prompt('나 포함 몇 명이서 나눴나요?', '2'));
    if (!n || n < 2 || n > 50) return;
    tx.settle = { total: tx.amount, people: n, per: Math.round(tx.amount / n), received: [], status: 'pending' };
    tx.amount = Settle.cost(tx.settle);
    toast(`받을 돈 ${won(Settle.owed(tx.settle))}원 · 입금이 캡처되면 자동으로 채워져요`);
  } else if (e.target.id === 'stClose') {
    if (!confirm('남은 사람에게 안 받고 정산을 끝낼까요? 못 받은 만큼 내 지출로 잡혀요.')) return;
    if (tx.settle.manual) tx.settle.owedLeft = 0;
    tx.settle.status = 'done'; tx.settle.people = tx.settle.received.length + 1; tx.amount = Settle.cost(tx.settle);
  } else if (e.target.id === 'stUndo') {
    if (!confirm('정산을 풀까요? 받은 입금은 다시 수입으로 기록되고, 지출은 원래 금액으로 돌아가요.')) return;
    tx.settle.received.forEach((r) => db.txs.push(r.part ? { ...r.part } : { id: uid(), ts: Date.now(), type: 'income', amount: r.amount, cat: 'ietc', date: r.date, pay: '계좌이체', memo: r.name || '입금' }));
    // 직접 묶은 정산이면 같이 묶었던 다른 결제도 되살림
    (tx.settle.parts || []).forEach((p) => { const q = { ...p, id: p.id || uid() }; delete q.settle; db.txs.push(q); });
    tx.amount = tx.settle.mainAmount ?? tx.settle.total; delete tx.settle;
  } else return;
  save(); render(); $('#amountInput').value = won(tx.amount); $('#amountInput').disabled = !!tx.settle; renderSettleBox(tx);
});
function updateMemoToggle() {
  const name = $('#memoInput').value.trim();
  const show = !!edit.orig && !!name && name !== edit.orig;
  $('#memoToggle').hidden = !show;
  if (show) {
    $('#memoToggleText').textContent = `다음에도 "${name}"(으)로`;
    $('#memoOrig').textContent = `원래: ${edit.orig}`;
  }
}
$('#memoInput').addEventListener('input', () => { updateMemoToggle(); updateCatToggle(); updateRvToggle(); });
$('#memoRemember').addEventListener('change', (e) => (edit.remember = e.target.checked));
fmtInput($('#amountInput'));
$('#fab').onclick = () => (view.tab === 'fixed' ? openFixed(null) : openTx(null, view.tab === 'cal' ? view.selDay : null));
$('#saveTx').onclick = () => {
  const amount = parseNum($('#amountInput').value);
  if (!amount && !(db.txs.find((t) => t.id === edit.id)?.settle)) return toast('금액을 입력하세요');
  if (!edit.cat) return toast('카테고리를 선택하세요');
  const date = $('#dateInput').value || ymd(new Date());
  const data = { type: edit.type, amount, cat: edit.cat, date, pay: $('#payInput').value, memo: $('#memoInput').value.trim() };
  const rv = edit.type === 'expense' ? $('#rvSelect').value || '' : '';
  let tx;
  if (edit.id) {
    tx = db.txs.find((t) => t.id === edit.id);
    if (edit.orig) data.orig = edit.orig;
    Object.assign(tx, data);
    if (edit.orig) applyAlias(edit.orig, data.memo, edit.remember, tx.id);
  } else { tx = { id: uid(), ts: Date.now(), ...data }; db.txs.push(tx); }
  if (rv) tx.reserve = rv; else delete tx.reserve;
  applySpread(tx);
  rememberChoices(tx, rv);
  save(); closeSheets();
  const [y, m] = date.split('-').map(Number);
  if (y !== view.y || m - 1 !== view.m) { view.y = y; view.m = m - 1; }
  render(); haptic('MEDIUM'); toast(edit.id ? '수정했어요' : '기록했어요');
};
$('#delTx').onclick = () => {
  if (!confirm('이 내역을 삭제할까요?')) return;
  db.txs = db.txs.filter((t) => t.id !== edit.id); save(); closeSheets(); render(); toast('삭제했어요');
};
document.addEventListener('click', (e) => {
  const tx = e.target.closest('.tx');
  if (tx) { const t = db.txs.find((x) => x.id === tx.dataset.id); if (t) openTx(t); }
  const cell = e.target.closest('.cal-cell[data-d]');
  if (cell) { view.selDay = view.selDay === cell.dataset.d ? null : cell.dataset.d; renderCal(); }
});

/* ===== 설정 동작 ===== */
function origName(k) {
  const t = db.txs.find((x) => x.src === 'ocr' && nkey(x.orig || '') === k);
  return t ? t.orig : k;
}
$('#aliasList').addEventListener('click', (e) => {
  const k = e.target.dataset.alias; if (k == null) return;
  if (!confirm(`"${origName(k)}" 이름 바꾸기를 삭제할까요? (이미 바뀐 내역은 그대로예요)`)) return;
  delete db.aliases[k]; save(); renderSettings();
});
fmtInput($('#budgetInput'));
$('#saveBudget').onclick = () => { db.budget = parseNum($('#budgetInput').value); save(); toast(db.budget ? '예산을 저장했어요' : '예산을 해제했어요'); };
$('#catSeg').addEventListener('click', (e) => {
  const t = e.target.closest('button')?.dataset.t; if (!t) return; view.catType = t; setSeg($('#catSeg'), t); renderSettings();
});
$('#catChips').addEventListener('click', (e) => {
  const id = e.target.dataset.del; if (!id) return;
  const t = view.catType;
  if (db.cats[t].length <= 1) return toast('최소 1개는 있어야 해요');
  const used = db.txs.some((x) => x.type === t && x.cat === id);
  if (!confirm(used ? '이 카테고리를 쓰는 내역은 "기타"로 표시돼요. 삭제할까요?' : '카테고리를 삭제할까요?')) return;
  db.cats[t] = db.cats[t].filter((c) => c.id !== id); save(); renderSettings();
});
$('#addCat').onclick = () => {
  const name = $('#newCatName').value.trim(); if (!name) return toast('이름을 입력하세요');
  db.cats[view.catType].push({ id: uid(), name, emoji: $('#newCatEmoji').value.trim() || '🏷️' });
  $('#newCatName').value = ''; $('#newCatEmoji').value = ''; save(); renderSettings(); toast('추가했어요');
};

// 백업
async function download(name, text, type) {
  if (NATIVE && P.Filesystem && P.Share) {
    try {
      const r = await P.Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: name, files: [r.uri] });
    } catch (e) { if (!String(e).includes('cancel')) toast('내보내기에 실패했어요'); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportJson').onclick = () => download(`가계부_백업_${ymd(new Date())}.json`, JSON.stringify(db), 'application/json');
$('#exportCsv').onclick = () => {
  const head = '날짜,구분,카테고리,금액,결제수단,메모\n';
  const rows = [...db.txs].sort((a, b) => a.date.localeCompare(b.date)).map((t) =>
    [t.date, t.type === 'income' ? '수입' : '지출', catOf(t.type, t.cat).name, t.amount, t.pay || '', `"${(t.memo || '').replace(/"/g, '""')}"`].join(','));
  download(`가계부_${ymd(new Date())}.csv`, '﻿' + head + rows.join('\n'), 'text/csv');
};
$('#importJson').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.txs)) throw 0;
    if (!confirm(`내역 ${d.txs.length}건을 불러옵니다. 현재 데이터는 덮어써져요.`)) return;
    db = Object.assign({ budget: 0, recurs: [], cats: structuredClone(DEFAULT_CATS) }, d); db.v2 = d.v2; migrate(); save(); render(); toast('불러왔어요');
  } catch (err) { toast('올바른 백업 파일이 아니에요'); }
  e.target.value = '';
};
$('#resetAll').onclick = () => {
  if (!confirm('모든 내역·설정을 삭제할까요? 되돌릴 수 없어요.')) return;
  db = { txs: [], budget: 0, recurs: [], cats: structuredClone(DEFAULT_CATS) }; migrate(); save(); render(); toast('초기화했어요');
};

/* ===== 매일 기록 알림 (앱 전용) ===== */
const REMIND_ID = 7001;
function initReminder() {
  if (!NATIVE || !P.LocalNotifications) return;
  $('#remindCard').hidden = false;
  const r = db.remind || { on: false, time: '21:00' };
  $('#remindOn').checked = r.on; $('#remindTime').value = r.time;
  const apply = async () => {
    const on = $('#remindOn').checked, time = $('#remindTime').value || '21:00';
    try {
      await P.LocalNotifications.cancel({ notifications: [{ id: REMIND_ID }] });
      if (on) {
        const perm = await P.LocalNotifications.requestPermissions();
        if (perm.display !== 'granted') { $('#remindOn').checked = false; toast('알림 권한이 필요해요'); db.remind = { on: false, time }; save(); return; }
        const [hour, minute] = time.split(':').map(Number);
        await P.LocalNotifications.schedule({ notifications: [{ id: REMIND_ID, title: '오늘 쓴 돈 기록하셨나요? 🪙', body: '잊기 전에 오늘 내역을 정리해보세요.', schedule: { on: { hour, minute } } }] });
        toast(`매일 ${time}에 알려드릴게요`);
      }
      db.remind = { on, time }; save();
    } catch (e) { toast('알림 설정에 실패했어요'); }
  };
  $('#remindOn').onchange = apply; $('#remindTime').onchange = () => $('#remindOn').checked && apply();
}

/* ===== 시작 ===== */
/* 이름 바꾸기 기억: 원래 인식 이름 → 바꾼 이름 */
function applyAlias(orig, name, remember, exceptId) {
  const k = nkey(orig);
  if (!k) return;
  if (remember && name && name !== orig) {
    const had = db.aliases[k];
    db.aliases[k] = name;
    if (db.learned) {
      const tx = db.txs.find((t) => t.id === exceptId);
      if (tx) db.learned[k] = tx.cat;
    }
    if (had !== name) {
      const others = db.txs.filter((t) => t.id !== exceptId && t.src === 'ocr' && nkey(t.orig || t.memo) === k && t.memo !== name);
      if (others.length && confirm(`기존 "${orig}" 내역 ${others.length}건도 "${name}"(으)로 바꿀까요?`)) {
        others.forEach((t) => { t.orig = t.orig || t.memo; t.memo = name; });
      }
    }
  } else if (db.aliases[k] && (!remember || name === orig)) {
    delete db.aliases[k];
  }
}

function migrate() {
  db.learned ||= {};
  db.aliases ||= {};
  // 예전 고정 항목: 그때처럼 자동 기록 유지
  db.recurs.forEach((r) => {
    if (r.cycle) return;
    r.cycle = 'month'; r.active = true; r.auto = true; r.pay ||= '카드';
    r.start ||= (r.since || ymd(new Date()).slice(0, 7)) + '-01';
  });
  if (!db.v2) {
    if (!db.cats.expense.some((c) => c.id === 'send')) {
      const i = db.cats.expense.findIndex((c) => c.id === 'etc');
      db.cats.expense.splice(i < 0 ? db.cats.expense.length : i, 0, { id: 'send', name: '송금', emoji: '💸' });
    }
    db.v2 = true; save();
  }
}

// 모든 스크립트(parser/ocr/fixed/insights)가 로드된 뒤 시작
window.addEventListener('DOMContentLoaded', async () => {
  await loadNative();
  migrate();
  applyRecurs();
  render();
  initReminder();
  if (NATIVE) {
    if (P.SplashScreen) P.SplashScreen.hide().catch(() => {});
    if (P.StatusBar) {
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      P.StatusBar.setStyle({ style: dark ? 'DARK' : 'LIGHT' }).catch(() => {});
    }
    // 앱으로 돌아올 때 고정 항목 다시 확인
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { applyRecurs(); render(); } });
  }
});
if (!NATIVE && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
}
