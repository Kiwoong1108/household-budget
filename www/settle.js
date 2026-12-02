'use strict';
/* ===== 총무 정산(N분의 1) =====
 * 큰 지출 1건 + 비슷한 금액 입금 여러 건 → "나 포함 N명이서 나눴구나" 추정
 * 처리하면 입금은 수입에서 빠지고, 지출은 내가 실제로 낸 돈만 남음.
 * tx.settle = { total, people, per, received: [{ name, amount, date }], status: 'done' | 'pending' }
 */
(function (root) {
  const tol = (a) => Math.max(100, a * 0.03);
  const addDays = (ds, n) => { const d = new Date(ds + 'T00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const near = (a, b) => Math.abs(a - b) <= tol(b);

  // 내가 실제로 부담하는 돈 = 총액 − 받은 돈 − (아직 받을 돈)
  function owed(s) {
    if (s.status !== 'pending') return 0;
    if (s.manual) return Math.max(0, s.owedLeft || 0); // 직접 묶은 정산: 받을 돈을 직접 입력
    return Math.max(0, s.people - 1 - s.received.length) * s.per;
  }
  function cost(s) {
    const got = s.received.reduce((a, r) => a + r.amount, 0);
    return Math.max(0, s.total - got - owed(s));
  }
  // 직접 고른 지출들 + 입금들 → 정산 데이터
  // exps: [{ amount, part }] (part = 원래 내역 정보, 정산 풀 때 되살림), incs: [{ name, amount, date }]
  function manual(exps, incs, owedLeft = 0) {
    const sorted = exps.slice().sort((a, b) => b.amount - a.amount);
    const main = sorted[0];
    const left = Math.max(0, owedLeft || 0);
    const received = incs.map((x) => ({ name: x.name, amount: x.amount, date: x.date, ...(x.part ? { part: x.part } : {}) }));
    return {
      main,
      settle: {
        manual: true, total: exps.reduce((a, e) => a + e.amount, 0), received, owedLeft: left, per: 0,
        people: received.length + 1, status: left > 0 ? 'pending' : 'done',
        mainAmount: main.amount, parts: sorted.slice(1).map((e) => ({ ...e.part })),
      },
    };
  }

  /* entries: [{ key, type, amount, date, name, kind }] (캡처 항목 + 최근 저장 내역)
   * pendings: [{ key, date, name, settle }] (정산 중인 저장 내역)
   * 반환: 제안 목록 */
  function detect(entries, pendings = []) {
    const used = new Set();
    const incs = entries.filter((e) => e.type === 'income' && e.kind !== 'move' && e.amount >= 1000 && !/bonus|salary/.test(e.cat || ''));
    const out = [];

    // 1) 정산 중인 건에 새 입금 채우기
    pendings.forEach((p) => {
      const s = p.settle;
      const need = s.people - 1 - s.received.length;
      if (need <= 0) return;
      const cand = incs.filter((x) => !used.has(x.key) && x.date >= addDays(p.date, -1) && x.date <= addDays(p.date, 30) && near(x.amount, s.per))
        .sort((a, b) => a.date.localeCompare(b.date)).slice(0, need);
      if (!cand.length) return;
      cand.forEach((x) => used.add(x.key));
      out.push({ id: 'f' + p.key, kind: 'fill', exp: p, group: cand, people: s.people, state: 'yes' });
    });

    // 2) 새 정산 찾기 (큰 지출부터)
    const exps = entries.filter((e) => e.type === 'expense' && e.kind !== 'move' && e.amount >= 6000 && !e.settled)
      .sort((a, b) => b.amount - a.amount);
    exps.forEach((E) => {
      if (used.has(E.key)) return;
      const win = incs.filter((x) => !used.has(x.key) && x.amount < E.amount && x.date >= addDays(E.date, -1) && x.date <= addDays(E.date, 7));
      let best = null;
      [...new Set(win.map((x) => x.amount))].forEach((a) => {
        const group = win.filter((x) => near(x.amount, a));
        const n = Math.round(E.amount / a);
        if (n < 2 || n > 30 || !near(E.amount / n, a)) return;
        const c = group.length;
        if (c < n - 1 && c < 2) return; // 일부만 입금된 경우는 2건 이상일 때만 추정
        const score = (c >= n - 1 ? 1000 : 0) + Math.min(c, n - 1);
        if (!best || score > best.score) best = { score, n, group: group.sort((p, q) => p.date.localeCompare(q.date)) };
      });
      if (!best) return;
      const take = best.group.slice(0, best.n - 1);
      used.add(E.key); take.forEach((x) => used.add(x.key));
      out.push({ id: 'n' + E.key, kind: 'new', exp: E, group: best.group, people: best.n, state: 'ask' });
    });
    return out;
  }

  // 제안 + 인원수 → 실제로 묶을 입금, 정산 데이터
  function resolve(sug) {
    if (sug.kind === 'fill') {
      const s = sug.exp.settle;
      const received = [...s.received, ...sug.group.map((x) => ({ name: x.name, amount: x.amount, date: x.date }))];
      const settle = { ...s, received, status: received.length >= s.people - 1 ? 'done' : 'pending' };
      return { take: sug.group, settle };
    }
    const n = sug.people;
    const take = sug.group.slice(0, Math.max(0, n - 1));
    const per = Math.round(sug.exp.amount / n);
    const settle = {
      total: sug.exp.amount, people: n, per,
      received: take.map((x) => ({ name: x.name, amount: x.amount, date: x.date })),
      status: take.length >= n - 1 ? 'done' : 'pending',
    };
    return { take, settle };
  }

  const api = { detect, resolve, cost, owed, tol, manual };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Settle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
