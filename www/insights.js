'use strict';
/* ===== 오늘 쓸 수 있는 돈 · 카테고리 예산 · 무지출 데이 · 자주 가는 곳 · 저축 목표 ===== */

/* 고정 지출(구독·월세 등)과 연결된 내역인지 */
function isFixedTx(t) {
  if (t.type !== 'expense') return false;
  if (t.recur) return true;
  return db.recurs.some((r) => r.type === 'expense' && sameName(r, t));
}
// 이번 달에 나갈 고정 지출 총액 (매월 + 이번 달이 결제월인 매년)
function fixedThisMonth(y, m) {
  return db.recurs
    .filter((r) => r.type === 'expense' && r.active !== false && (r.cycle !== 'year' || (r.month ?? 0) === m))
    .filter((r) => !r.start || r.start <= `${y}-${pad(m + 1)}-31`)
    .reduce((a, r) => a + r.amount, 0);
}

/* ----- 1. 내역 탭: 오늘 쓸 수 있는 돈 ----- */
function renderToday() {
  const box = $('#todayCard');
  const now = new Date();
  const isCur = view.y === now.getFullYear() && view.m === now.getMonth();
  if (!isCur) { box.hidden = true; return; }
  box.hidden = false;
  if (!db.budget) {
    box.innerHTML = `<button class="today-empty" id="todaySetBudget">💡 월 예산을 정하면 <b>오늘 쓸 수 있는 돈</b>을 알려드려요 →</button>`;
    $('#todaySetBudget').onclick = openBudget;
    return;
  }
  const today = ymd(now);
  const last = new Date(view.y, view.m + 1, 0).getDate();
  const fixed = fixedThisMonth(view.y, view.m) + Math.round(reserveMonthly());
  // 하루 기본 예산 = (월 예산 − 고정 지출) ÷ 이번 달 일수
  const base = Math.max(0, Math.round((db.budget - fixed) / last));
  const varExp = monthTxs().filter((t) => t.type === 'expense' && !isFixedTx(t) && !isReserveTx(t)); // 예비비 지출은 하루 예산에서 제외
  // 이월 = 기록 시작일(이번 달 1일 이후)부터 어제까지 (기본 예산 − 그날 쓴 돈)의 합. 초과하면 마이너스
  const first = firstTxDate();
  const monthStart = `${view.y}-${pad(view.m + 1)}-01`;
  const startDs = first && first > monthStart ? first : monthStart;
  const startDay = startDs.slice(0, 7) === today.slice(0, 7) ? Number(startDs.slice(8)) : 1;
  const pastDays = Math.max(0, now.getDate() - startDay);
  // 여러 날로 나눈 지출은 하루 몫만 (dayVarSpend)
  let spentBefore = 0;
  for (let ds = startDs; ds < today; ds = dsAdd(ds, 1)) spentBefore += dayVarSpend(ds);
  const carry = base * pastDays - spentBefore;
  const todaySpent = dayVarSpend(today);
  const allow = base + carry;
  const left = allow - todaySpent;
  const over = left < 0;
  const carryTxt = carry > 0 ? ` + 이월 ${won(carry)}` : carry < 0 ? ` − 초과 ${won(-carry)}` : '';
  box.innerHTML = `
    <span class="lb"><span>${now.getMonth() + 1}월 ${now.getDate()}일 (${WEEK[now.getDay()]}) 쓸 수 있는 돈</span><em class="edit">✎ 예산 ${won(db.budget)}</em></span>
    <b class="${over ? 'exp' : ''}">${over ? won(-left) + '원 초과' : won(left) + '원 남음'}</b>
    <div class="bar"><i class="${over ? 'over' : ''}" style="width:${allow > 0 ? Math.min(100, (todaySpent / allow) * 100) : 100}%"></i></div>
    <small>기본 ${won(base)}${carryTxt} · 오늘 ${won(todaySpent)}원 씀${fixed ? ` · 고정·예비비 ${won(fixed)}원 제외` : ''}</small>`;
}

/* 오늘 카드 눌러서 월 예산 수정 */
function budgetCalcText(v) {
  if (!v) return '예산을 정하면 하루에 쓸 돈을 계산해드려요.';
  const now = new Date();
  const fixed = fixedThisMonth(now.getFullYear(), now.getMonth()) + Math.round(reserveMonthly());
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const base = Math.max(0, Math.round((v - fixed) / days));
  return fixed ? `고정 지출·예비비 ${won(fixed)}원 제외 → 하루 기본 ${won(base)}원 (${days}일 기준)` : `하루 기본 ${won(base)}원 (${days}일 기준)`;
}
function openBudget() {
  $('#bsAmount').value = db.budget ? won(db.budget) : '';
  $('#bsCalc').textContent = budgetCalcText(db.budget);
  $('#bsClear').hidden = !db.budget;
  openSheet($('#budgetSheet'));
  setTimeout(() => $('#bsAmount').focus(), 300);
}
fmtInput($('#bsAmount'));
$('#bsAmount').addEventListener('input', () => ($('#bsCalc').textContent = budgetCalcText(parseNum($('#bsAmount').value))));
$('#todayCard').addEventListener('click', (e) => { if (!e.target.closest('#todaySetBudget')) openBudget(); });
$('#bsSave').onclick = () => { db.budget = parseNum($('#bsAmount').value); save(); closeSheets(); render(); toast(db.budget ? '예산을 저장했어요' : '예산을 없앴어요'); };
$('#bsClear').onclick = () => { db.budget = 0; save(); closeSheets(); render(); toast('예산을 없앴어요'); };

/* ----- 2. 통계: 카테고리 예산 ----- */
let cbCat = null;
$('#catRank').addEventListener('click', (e) => {
  const row = e.target.closest('.rank.tap'); if (!row) return;
  cbCat = row.dataset.cat;
  const c = catOf('expense', cbCat);
  $('#cbTitle').textContent = `${c.emoji} ${c.name} 예산`;
  $('#cbHint').textContent = '매달 이 카테고리에 쓸 금액이에요. 80%를 넘으면 노랑, 넘기면 빨강으로 표시돼요.';
  const v = (db.catBudgets || {})[cbCat];
  $('#cbAmount').value = v ? won(v) : '';
  $('#cbClear').hidden = !v;
  openSheet($('#catBudgetSheet'));
  setTimeout(() => $('#cbAmount').focus(), 300);
});
fmtInput($('#cbAmount'));
$('#cbSave').onclick = () => {
  const v = parseNum($('#cbAmount').value);
  db.catBudgets ||= {};
  if (v) db.catBudgets[cbCat] = v; else delete db.catBudgets[cbCat];
  save(); closeSheets(); render(); toast(v ? '예산을 저장했어요' : '예산을 없앴어요');
};
$('#cbClear').onclick = () => { delete (db.catBudgets || {})[cbCat]; save(); closeSheets(); render(); toast('예산을 없앴어요'); };
// 통계 탭에서 예산이 있는 카테고리는 지출이 없어도 보이게 하려고 catRank가 0원 행을 포함함

/* ----- 3. 무지출 데이 ----- */
function firstTxDate() {
  let m = null;
  db.txs.forEach((t) => { if (!m || t.date < m) m = t.date; });
  return m;
}
// 그 달의 무지출 날짜 목록 (기록을 시작한 날 ~ 오늘, 고정 지출 제외)
function noSpendDays(y, m) {
  const first = firstTxDate(); if (!first) return [];
  const today = ymd(new Date());
  const spent = new Set(db.txs.filter((t) => t.type === 'expense' && !isFixedTx(t) && !isReserveTx(t) && !t.spread).map((t) => t.date));
  db.txs.forEach((t) => { if (t.spread && t.type === 'expense') for (let ds = t.spread.from; ds <= t.spread.to; ds = dsAdd(ds, 1)) spent.add(ds); });
  const out = [];
  const last = new Date(y, m + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const ds = `${y}-${pad(m + 1)}-${pad(d)}`;
    if (ds > today) break;
    if (ds < first) continue;
    if (!spent.has(ds)) out.push(ds);
  }
  return out;
}
function noSpendStreak() {
  const first = firstTxDate(); if (!first) return 0;
  const spent = new Set(db.txs.filter((t) => t.type === 'expense' && !isFixedTx(t) && !isReserveTx(t) && !t.spread).map((t) => t.date));
  db.txs.forEach((t) => { if (t.spread && t.type === 'expense') for (let ds = t.spread.from; ds <= t.spread.to; ds = dsAdd(ds, 1)) spent.add(ds); });
  let n = 0;
  const d = new Date();
  // 오늘 아직 안 썼으면 오늘부터, 썼으면 0
  while (true) {
    const ds = ymd(d);
    if (ds < first || spent.has(ds)) break;
    n++; d.setDate(d.getDate() - 1);
  }
  return n;
}
function renderNoSpend() {
  const days = noSpendDays(view.y, view.m);
  const now = new Date();
  const isCur = view.y === now.getFullYear() && view.m === now.getMonth();
  const streak = isCur ? noSpendStreak() : 0;
  const passed = isCur ? now.getDate() : new Date(view.y, view.m + 1, 0).getDate();
  $('#noSpend').innerHTML = `
    <div><span>이번 달 무지출</span><b>${days.length}일</b><small>${passed}일 중</small></div>
    <div><span>연속 기록</span><b>${isCur ? streak + '일' : '-'}</b><small>${isCur ? (streak ? '오늘까지 🌱' : '오늘은 지출이 있어요') : '지난 달'}</small></div>`;
}

/* ----- 4. 자주 가는 곳 TOP 5 ----- */
let topKey = 'count';
$('#topSeg').addEventListener('click', (e) => {
  const k = e.target.closest('button')?.dataset.k; if (!k) return;
  topKey = k; $('#topSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  renderTopPlaces();
});
function renderTopPlaces() {
  const g = {};
  monthTxs().filter((t) => t.type === 'expense' && !isFixedTx(t) && t.memo && t.cat !== 'send').forEach((t) => {
    const k = nkey(t.memo);
    (g[k] ||= { name: t.memo, cat: t.cat, count: 0, sum: 0 });
    g[k].count++; g[k].sum += t.amount;
  });
  const rows = Object.values(g).sort((a, b) => b[topKey] - a[topKey] || b.sum - a.sum).slice(0, 5);
  $('#topPlaces').innerHTML = rows.length ? rows.map((r, i) => `<div class="top-row">
      <span class="no">${i + 1}</span><span class="ic">${esc(catOf('expense', r.cat).emoji)}</span>
      <span class="nm">${esc(r.name)}</span><span class="ct">${r.count}번</span><b>${won(r.sum)}원</b></div>`).join('')
    : '<div class="empty" style="padding:16px 0">이번 달 가맹점 기록이 없어요</div>';
}

/* ----- 5. 고정 탭: 저축 목표 ----- */
const goalSaved = (g) => (g.logs || []).reduce((a, l) => a + l.amount, 0);
function renderGoals() {
  const goals = db.goals || [];
  $('#goalList').innerHTML = goals.length ? goals.map((g) => {
    const saved = goalSaved(g), pct = g.target ? saved / g.target : 0, done = pct >= 1;
    let plan = '';
    if (!done && g.due) {
      const now = new Date(), due = new Date(g.due + 'T00:00');
      const months = Math.max(1, (due.getFullYear() - now.getFullYear()) * 12 + due.getMonth() - now.getMonth());
      const dday = Math.ceil((due - new Date(ymd(now) + 'T00:00')) / 864e5);
      plan = dday >= 0 ? `D-${dday} · 월 ${won(Math.ceil((g.target - saved) / months / 100) * 100)}원씩` : '목표일 지남';
    }
    return `<div class="goal ${done ? 'done' : ''}" data-gid="${g.id}">
      <div class="g-top"><span class="ic">${esc(g.emoji || '🎯')}</span>
        <div class="mid"><b>${esc(g.name)}</b><small>${done ? '🎉 목표 달성!' : plan || '목표일 없음'}</small></div>
        <button class="btn g-dep" data-gid="${g.id}">+ 적립</button></div>
      <div class="bar"><i style="width:${Math.min(100, pct * 100)}%"></i></div>
      <div class="g-num"><span><b>${won(saved)}</b> / ${won(g.target)}원</span><span>${Math.floor(pct * 100)}%</span></div>
    </div>`;
  }).join('') : '<div class="goal-empty">여행, 노트북처럼 모으고 싶은 목표를 추가해보세요 🎯</div>';
}
let gEdit = null;
function openGoal(g) {
  gEdit = g ? g.id : null;
  $('#gTitle').textContent = g ? '저축 목표 수정' : '저축 목표 추가';
  $('#gEmoji').value = g?.emoji || ''; $('#gName').value = g?.name || '';
  $('#gTarget').value = g ? won(g.target) : ''; $('#gDue').value = g?.due || '';
  $('#gDel').hidden = !g;
  const logs = (g?.logs || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  $('#gLogs').innerHTML = logs.length ? `<div class="g-logs"><small>기록</small>${logs.slice(0, 20).map((l) =>
    `<div class="g-log"><span>${l.date.slice(5).replace('-', '/')}</span><span class="m">${esc(l.memo || (l.src === 'ocr' ? '캡처' : ''))}</span><b class="${l.amount < 0 ? 'exp' : 'inc'}">${l.amount < 0 ? '' : '+'}${won(l.amount)}</b><button data-lid="${l.id}">×</button></div>`).join('')}</div>` : '';
  openSheet($('#goalSheet'));
}
fmtInput($('#gTarget'));
$('#goalAdd').onclick = () => openGoal(null);
$('#goalList').addEventListener('click', (e) => {
  const dep = e.target.closest('.g-dep');
  if (dep) { e.stopPropagation(); return openDeposit(dep.dataset.gid); }
  const card = e.target.closest('.goal'); if (card) openGoal(db.goals.find((g) => g.id === card.dataset.gid));
});
$('#gLogs').addEventListener('click', (e) => {
  const id = e.target.dataset.lid; if (!id) return;
  const g = db.goals.find((x) => x.id === gEdit); if (!g) return;
  g.logs = g.logs.filter((l) => l.id !== id); save(); openGoal(g); render();
});
$('#gSave').onclick = () => {
  const name = $('#gName').value.trim(); if (!name) return toast('목표 이름을 입력하세요');
  const target = parseNum($('#gTarget').value); if (!target) return toast('목표 금액을 입력하세요');
  db.goals ||= [];
  const data = { name, emoji: $('#gEmoji').value.trim(), target, due: $('#gDue').value };
  if (gEdit) Object.assign(db.goals.find((g) => g.id === gEdit), data);
  else db.goals.push({ id: uid(), logs: [], ...data });
  save(); closeSheets(); render(); toast('저장했어요');
};
$('#gDel').onclick = () => {
  if (!confirm('이 저축 목표를 삭제할까요? 적립 기록도 함께 지워져요.')) return;
  db.goals = db.goals.filter((g) => g.id !== gEdit); save(); closeSheets(); render();
};
let dGoal = null, dMode = 'in';
function openDeposit(gid) {
  dGoal = gid; dMode = 'in';
  const g = db.goals.find((x) => x.id === gid);
  $('#dTitle').textContent = `${g.emoji || '🎯'} ${g.name}`;
  $('#dMode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === 'in'));
  $('#dAmount').value = ''; $('#dMemo').value = ''; $('#dDate').value = ymd(new Date());
  openSheet($('#depSheet'));
  setTimeout(() => $('#dAmount').focus(), 300);
}
fmtInput($('#dAmount'));
$('#dMode').addEventListener('click', (e) => {
  const m = e.target.closest('button')?.dataset.m; if (!m) return;
  dMode = m; $('#dMode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
});
$('#dSave').onclick = () => {
  const v = parseNum($('#dAmount').value); if (!v) return toast('금액을 입력하세요');
  const g = db.goals.find((x) => x.id === dGoal); if (!g) return;
  addGoalLog(g, dMode === 'out' ? -v : v, $('#dDate').value || ymd(new Date()), $('#dMemo').value.trim(), 'manual');
  save(); closeSheets(); render(); haptic('MEDIUM');
  toast(goalSaved(g) >= g.target ? '🎉 목표 달성!' : dMode === 'out' ? '꺼냈어요' : '모았어요');
};
function addGoalLog(g, amount, date, memo, src) {
  (g.logs ||= []).push({ id: uid(), amount, date, memo, src });
}

// 고정 탭 렌더에 저축 목표 포함
const _renderFixed = renderFixed;
renderFixed = function () { _renderFixed(); renderGoals(); };
