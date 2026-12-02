'use strict';
/* ===== 🤝 N빵: 내역에서 지출·입금을 직접 골라 정산으로 묶기 (금액이 제각각이어도 OK) ===== */
(() => {
  let on = false;
  const sel = new Set();

  const picked = () => [...sel].map((id) => db.txs.find((t) => t.id === id)).filter(Boolean);
  function summary() {
    const ts = picked();
    const exps = ts.filter((t) => t.type === 'expense'), incs = ts.filter((t) => t.type === 'income');
    const pend = exps.find((t) => t.settle);
    const X = exps.reduce((a, t) => a + (t.settle ? 0 : t.amount), 0);
    const Y = incs.reduce((a, t) => a + t.amount, 0);
    return { exps, incs, pend, X, Y };
  }
  // 받을 돈: 직접 입력 안 했으면 (정산 중일 때) 남은 받을 돈 − 이번 입금으로 자동 계산
  function owedValue() {
    const { pend, Y } = summary();
    if ($('#nbOwed').dataset.touched || !pend) return parseNum($('#nbOwed').value);
    return Math.max(0, Settle.owed(pend.settle) - Y);
  }
  function renderBar() {
    const { exps, incs, pend, X, Y } = summary();
    const Z = owedValue();
    let html;
    if (pend) {
      const s = pend.settle;
      const owedNow = Math.max(0, Settle.owed(s) - Y);
      html = `<b>🤝 "${esc(pend.memo)}" 정산에 입금 ${incs.length}건 추가</b>
        <small>받을 돈 ${won(Settle.owed(s))} → ${won(Z)}원 · 내 지출 <em>${won(Math.max(0, s.total - s.received.reduce((a, r) => a + r.amount, 0) - Y - Z))}원</em></small>`;
      if (!$('#nbOwed').dataset.touched) $('#nbOwed').value = owedNow ? won(owedNow) : '';
    } else if (!exps.length) {
      html = `<b>① 내가 결제한 지출을 눌러주세요</b><small>여러 건이면 다 골라도 돼요 (1차·2차)</small>`;
    } else {
      html = `<b>지출 ${exps.length}건 ${won(X)} − 입금 ${incs.length}건 ${won(Y)}${Z ? ` − 받을 돈 ${won(Z)}` : ''}</b>
        <small>${incs.length ? '' : '② 친구들한테 받은 입금을 눌러주세요 · '}→ 내 지출 <em>${won(Math.max(0, X - Y - Z))}원</em></small>`;
    }
    $('#nbSum').innerHTML = html;
    $('#nbDone').disabled = !(pend ? incs.length : exps.length && (incs.length || Z));
  }
  function decorate() {
    if (!on) return;
    document.querySelectorAll('#txList .tx').forEach((el) => el.classList.toggle('nb-sel', sel.has(el.dataset.id)));
  }
  function setMode(v) {
    on = v; sel.clear();
    document.body.classList.toggle('nb-mode', on);
    $('#nbBar').hidden = !on; $('#nbHint').hidden = !on;
    $('#nbOwed').value = ''; delete $('#nbOwed').dataset.touched;
    $('#nbBtn').classList.toggle('on', on);
    if (on) { if (view.tab !== 'list') document.querySelector('.tabbar [data-tab=list]').click(); renderBar(); }
    document.querySelectorAll('.nb-sel').forEach((el) => el.classList.remove('nb-sel'));
  }

  // 목록을 다시 그릴 때마다 선택 표시 유지
  const _renderList = renderList;
  renderList = function () { _renderList(); decorate(); };

  // N빵 모드에서는 내역을 누르면 수정 대신 선택
  document.addEventListener('click', (e) => {
    if (!on) return;
    const el = e.target.closest('#txList .tx'); if (!el) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const t = db.txs.find((x) => x.id === el.dataset.id); if (!t) return;
    if (sel.has(t.id)) sel.delete(t.id);
    else {
      if (t.settle && (t.settle.status === 'done' || t.type !== 'expense')) return toast('이미 정산이 끝난 내역이에요');
      const cur = summary();
      if (t.settle && cur.exps.length) return toast('정산 중인 내역은 입금만 함께 고를 수 있어요');
      if (!t.settle && t.type === 'expense' && cur.pend) return toast('정산 중인 내역에는 입금만 추가할 수 있어요');
      sel.add(t.id);
    }
    el.classList.toggle('nb-sel', sel.has(t.id));
    haptic('LIGHT'); renderBar();
  }, true);

  $('#nbBtn').onclick = () => setMode(!on);
  $('#nbCancel').onclick = () => setMode(false);
  fmtInput($('#nbOwed'));
  $('#nbOwed').addEventListener('input', () => { $('#nbOwed').dataset.touched = '1'; renderBar(); });

  $('#nbDone').onclick = () => {
    const { exps, incs, pend } = summary();
    const Z = owedValue();
    const incIds = new Set(incs.map((t) => t.id));
    if (pend) {
      // 정산 중인 건에 입금 추가 (자동 감지로 만든 정산도 직접 관리 방식으로 바꿈)
      const s = pend.settle;
      const recv = [...s.received, ...incs.map((t) => ({ name: t.memo || '입금', amount: t.amount, date: t.date }))];
      pend.settle = { ...s, manual: true, received: recv, owedLeft: Z, people: recv.length + 1, per: 0, status: Z > 0 ? 'pending' : 'done', mainAmount: s.mainAmount ?? s.total, parts: s.parts || [] };
      pend.amount = Settle.cost(pend.settle);
    } else {
      const r = Settle.manual(exps.map((t) => ({ amount: t.amount, part: { ...t } })), incs.map((t) => ({ name: t.memo || '입금', amount: t.amount, date: t.date })), Z);
      const main = db.txs.find((t) => t.id === r.main.part.id);
      main.settle = r.settle; main.amount = Settle.cost(r.settle);
      const partIds = new Set(r.settle.parts.map((p) => p.id));
      db.txs = db.txs.filter((t) => !partIds.has(t.id));
    }
    db.txs = db.txs.filter((t) => !incIds.has(t.id));
    save(); setMode(false); render(); haptic('MEDIUM');
    toast(Z ? `정산 중으로 저장했어요 · 받을 돈 ${won(Z)}원` : '정산 완료! 내 몫만 지출로 남겼어요');
  };
})();
