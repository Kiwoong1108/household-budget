'use strict';
/* ===== 🤝 N빵: 지출·입금을 직접 골라 정산으로 묶기 =====
 * 하단 바를 "💳 총 결제" / "💰 받은 돈" 두 칸으로 나눔.
 * 칸을 눌러 고른 다음 내역을 누르면 그 칸에 담김 (입금은 항상 '받은 돈'으로).
 */

// 두 칸짜리 바 (내역 탭 · 캡처 화면 공용)
function makeNbBar(root, owedInput) {
  const api = { slot: 'pay', onChange: () => {} };
  root.querySelector('.nb-slots').addEventListener('click', (e) => {
    const b = e.target.closest('.nb-slot'); if (!b) return;
    api.setSlot(b.dataset.slot);
  });
  api.setSlot = (v) => {
    api.slot = v;
    root.querySelectorAll('.nb-slot').forEach((x) => x.classList.toggle('on', x.dataset.slot === v));
    root.querySelector('.nb-tip').textContent = v === 'pay' ? '지출을 누르면 총 결제에 담겨요' : '누르면 받은 돈에 담겨요';
  };
  api.show = ({ payAmt, payN, recvAmt, recvN, owed, extra }) => {
    root.querySelector('.v-pay').textContent = won(payAmt) + '원';
    root.querySelector('.n-pay').textContent = payN ? `${payN}건${extra ? ' · ' + extra : ''}` : '지출을 눌러 담기';
    root.querySelector('.v-recv').textContent = won(recvAmt) + '원';
    root.querySelector('.n-recv').textContent = recvN ? `${recvN}건` : '입금을 눌러 담기';
    root.querySelector('.v-res').textContent = won(Math.max(0, payAmt - recvAmt - owed)) + '원';
  };
  fmtInput(owedInput);
  return api;
}

(() => {
  let on = false;
  const pay = new Set(), recv = new Set();
  const bar = makeNbBar($('#nbBar'), $('#nbOwed'));
  bar.setSlot('pay');

  const tx = (id) => db.txs.find((t) => t.id === id);
  const pend = () => [...pay].map(tx).find((t) => t?.settle);
  // 받을 돈: 직접 입력 안 했으면 (정산 중 건이면) 남은 받을 돈 − 이번에 받은 돈
  function owedValue() {
    const p = pend(), Y = [...recv].reduce((a, id) => a + (tx(id)?.amount || 0), 0);
    if ($('#nbOwed').dataset.touched || !p) return parseNum($('#nbOwed').value);
    return Math.max(0, Settle.owed(p.settle) - Y);
  }
  function update() {
    const p = pend();
    const payAmt = p ? p.settle.total - p.settle.received.reduce((a, r) => a + r.amount, 0) : [...pay].reduce((a, id) => a + (tx(id)?.amount || 0), 0);
    const recvAmt = [...recv].reduce((a, id) => a + (tx(id)?.amount || 0), 0);
    const owed = owedValue();
    if (p && !$('#nbOwed').dataset.touched) $('#nbOwed').value = owed ? won(owed) : '';
    bar.show({ payAmt, payN: pay.size, recvAmt, recvN: recv.size, owed, extra: p ? `"${p.memo}" 정산 중` : '' });
    $('#nbDone').disabled = !(pay.size && (recv.size || owed));
    decorate();
  }
  function decorate() {
    if (!on) return;
    document.querySelectorAll('#txList .tx').forEach((el) => {
      const id = el.dataset.id;
      el.classList.toggle('nb-pay', pay.has(id)); el.classList.toggle('nb-recv', recv.has(id));
      if (pay.has(id)) el.dataset.nb = '결제'; else if (recv.has(id)) el.dataset.nb = '받음'; else delete el.dataset.nb;
    });
  }
  function setMode(v) {
    on = v; pay.clear(); recv.clear();
    document.body.classList.toggle('nb-mode', on);
    $('#nbBar').hidden = !on; $('#nbHint').hidden = !on;
    $('#nbOwed').value = ''; delete $('#nbOwed').dataset.touched;
    $('#nbBtn').classList.toggle('on', on);
    bar.setSlot('pay');
    document.querySelectorAll('#txList .tx').forEach((el) => { el.classList.remove('nb-pay', 'nb-recv'); delete el.dataset.nb; });
    if (on) { if (view.tab !== 'list') document.querySelector('.tabbar [data-tab=list]').click(); update(); }
  }

  const _renderList = renderList;
  renderList = function () { _renderList(); decorate(); };

  document.addEventListener('click', (e) => {
    if (!on) return;
    const el = e.target.closest('#txList .tx'); if (!el) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const t = tx(el.dataset.id); if (!t) return;
    if (pay.has(t.id)) pay.delete(t.id);
    else if (recv.has(t.id)) recv.delete(t.id);
    else {
      if (t.settle && (t.settle.status === 'done' || t.type !== 'expense')) return toast('이미 정산이 끝난 내역이에요');
      // 입금은 항상 '받은 돈', 지출은 지금 고른 칸으로
      const slot = t.type === 'income' ? 'recv' : bar.slot;
      if (slot === 'pay') {
        if (t.settle && pay.size) return toast('정산 중인 내역은 혼자만 총 결제에 담을 수 있어요');
        if (pend()) return toast('정산 중인 내역에는 받은 돈만 추가할 수 있어요');
        pay.add(t.id);
      } else {
        if (t.settle) return toast('정산 중인 내역은 총 결제 칸에 담아주세요');
        recv.add(t.id);
      }
    }
    haptic('LIGHT'); update();
  }, true);

  $('#nbBtn').onclick = () => setMode(!on);
  $('#nbCancel').onclick = () => setMode(false);
  $('#nbOwed').addEventListener('input', () => { $('#nbOwed').dataset.touched = '1'; update(); });

  const recvEntry = (t) => ({ name: t.memo || '입금', amount: t.amount, date: t.date, ...(t.type === 'expense' ? { part: { ...t } } : {}) });
  $('#nbDone').onclick = () => {
    const Z = owedValue();
    const p = pend();
    const recvTx = [...recv].map(tx).filter(Boolean);
    if (p) {
      const s = p.settle;
      const received = [...s.received, ...recvTx.map(recvEntry)];
      p.settle = { ...s, manual: true, received, owedLeft: Z, people: received.length + 1, per: 0, status: Z > 0 ? 'pending' : 'done', mainAmount: s.mainAmount ?? s.total, parts: s.parts || [] };
      p.amount = Settle.cost(p.settle);
    } else {
      const exps = [...pay].map(tx).filter(Boolean);
      const r = Settle.manual(exps.map((t) => ({ amount: t.amount, part: { ...t } })), recvTx.map(recvEntry), Z);
      const main = tx(r.main.part.id);
      main.settle = r.settle; main.amount = Settle.cost(r.settle);
      const partIds = new Set(r.settle.parts.map((x) => x.id));
      db.txs = db.txs.filter((t) => !partIds.has(t.id));
    }
    db.txs = db.txs.filter((t) => !recv.has(t.id));
    save(); setMode(false); render(); haptic('MEDIUM');
    toast(Z ? `정산 중으로 저장했어요 · 받을 돈 ${won(Z)}원` : '정산 완료! 내 몫만 지출로 남겼어요');
  };
})();
