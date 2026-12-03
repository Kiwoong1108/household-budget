'use strict';
/* ===== 캡처 → 글자 인식 → 거래 추가 =====
 * 안드로이드 앱: Google ML Kit (기기 안에서 처리)
 * 웹·iOS: Tesseract.js (브라우저 안에서 처리, 처음 한 번 언어 데이터 다운로드)
 */
(() => {
  const RP = window.ReceiptParser;
  const HAS_MLKIT = NATIVE && CAP.isPluginAvailable && CAP.isPluginAvailable('TextRecognition');
  let items = [];
  let busy = false;
  let imgSeq = 0;
  let sugs = [];        // 정산 제안
  let sugMemo = {};     // 제안별로 사용자가 고른 상태/인원 (사진 추가해도 유지)

  const fileToDataURL = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
  const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

  function setStatus(text, pct) {
    $('#scanStatus').innerHTML = esc(text) + (pct != null ? `<div class="pbar"><i style="width:${Math.round(pct * 100)}%"></i></div>` : '');
  }

  /* --- ML Kit (안드로이드) --- */
  async function recognizeMLKit(dataURL, img) {
    const name = `ocr_${Date.now()}.jpg`;
    const { uri } = await P.Filesystem.writeFile({ path: name, data: dataURL.split(',')[1], directory: 'CACHE' });
    try {
      const res = await P.TextRecognition.processImage({ path: uri, script: 'KOREAN' });
      const lines = [];
      (res.blocks || []).forEach((b) => (b.lines || []).forEach((l) => {
        const bb = l.boundingBox; if (!bb) return;
        lines.push({ text: l.text, l: bb.left, t: bb.top, r: bb.right, b: bb.bottom });
      }));
      return { lines, W: img.naturalWidth };
    } finally {
      P.Filesystem.deleteFile({ path: name, directory: 'CACHE' }).catch(() => {});
    }
  }

  /* --- Tesseract (웹·iOS) --- */
  let tessWorker = null;
  let tessProgress = () => {}; // 지금 진행 중인 단계의 진행률 표시 함수 (워커는 한 번만 만들어서 매번 바꿔 끼움)
  function loadScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  }
  async function getTess(onProgress) {
    if (tessWorker) return tessWorker;
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js');
    tessWorker = await Tesseract.createWorker('kor+eng', 1, {
      logger: (m) => { if (m.status && m.progress != null) tessProgress(m); },
    });
    await tessWorker.setParameters({ tessedit_pageseg_mode: '11' });
    return tessWorker;
  }
  function preprocess(img, mode) {
    // 2배 확대 + 흑백 + (다크모드면) 반전 → 인식률 향상
    const scale = Math.min(2, 2600 / img.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const dark = sum / (px.length / 4) < 110;
    for (let i = 0; i < px.length; i += 4) {
      // 파란 +금액처럼 색 있는 글자도 진하게: 다크모드는 가장 밝은 채널, 라이트모드는 가장 어두운 채널 사용
      let y;
      if (mode === 'lum') { y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; if (dark) y = 255 - y; }
      else y = dark ? 255 - Math.min(255, Math.max(0, (Math.max(px[i], px[i + 1], px[i + 2]) - 30) * 1.6))
                    : Math.min(px[i], px[i + 1], px[i + 2]);
      px[i] = px[i + 1] = px[i + 2] = y;
    }
    g.putImageData(d, 0, 0);
    return { canvas: c, scale };
  }
  async function recognizeTess(img, onProgress, mode) {
    tessProgress = onProgress;
    const w = await getTess(onProgress);
    const { canvas, scale } = preprocess(img, mode);
    const { data } = await w.recognize(canvas, {}, { blocks: true, text: false });
    const lines = [];
    (data.blocks || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => {
      const bb = l.bbox;
      lines.push({ text: l.text, l: bb.x0 / scale, t: bb.y0 / scale, r: bb.x1 / scale, b: bb.y1 / scale });
    })));
    return { lines, W: img.naturalWidth };
  }

  /* --- 흐름 --- */
  async function handleFiles(files) {
    if (!files.length || busy) return;
    busy = true;
    $('#scanSave').disabled = true;
    if (!$('#scanSheet').classList.contains('on')) { items = []; sugs = []; sugMemo = {}; if (pick.on) setPick(false); $('#scanSettle').innerHTML = ''; $('#scanDate').value = ymd(new Date()); openSheet($('#scanSheet')); }
    renderItems();
    const learned = db.learned || {};
    try {
      for (let i = 0; i < files.length; i++) {
        const tag = files.length > 1 ? ` (${i + 1}/${files.length})` : '';
        setStatus('글자 읽는 중' + tag, HAS_MLKIT ? null : 0);
        const dataURL = await fileToDataURL(files[i]);
        const img = await loadImg(dataURL);
        const opt = { today: new Date(), learned };
        let rows;
        if (HAS_MLKIT) {
          const ocr = await recognizeMLKit(dataURL, img);
          rows = RP.parse(ocr.lines, ocr.W, opt);
        } else {
          // 웹 OCR은 색·명암에 따라 놓치는 줄이 있어 두 가지 방식으로 읽고 합침
          const prog = (k) => (m) => setStatus((m.status.includes('load') ? '인식 엔진 준비 중' : `글자 읽는 중 ${k}/2`) + tag, m.progress);
          const a = await recognizeTess(img, prog(1), 'max');
          const b = await recognizeTess(img, prog(2), 'lum');
          rows = RP.merge(RP.parse(a.lines, a.W, opt), RP.parse(b.lines, b.W, opt));
        }
        const imgId = ++imgSeq;
        rows.forEach((r) => addItem(r, imgId));
        renderItems();
      }
      runSettle();
      const n = items.filter((x) => x.on).length;
      setStatus(items.length ? `${items.length}건 찾았어요 · ${n}건 선택됨` : '');
    } catch (e) {
      console.error(e);
      setStatus(HAS_MLKIT ? '인식에 실패했어요. 다른 캡처로 시도해보세요.' : '인식에 실패했어요. 인터넷 연결을 확인해주세요 (처음 한 번 인식 데이터를 받아요).');
    }
    busy = false;
    updateSaveBtn();
  }

  function addItem(r, imgId) {
    const date = r.date ? ymd(r.date) : null;
    const key = (d) => `${d}|${r.type}|${r.amount}|${RP.norm(r.title)}`;
    // 겹치는 캡처(다른 이미지)에 같은 내역 → 한 번만 (같은 이미지 안의 똑같은 내역은 실제로 두 번 쓴 것)
    const dupBatch = items.some((x) => x.img !== imgId && (x.date || '') === (date || '') && x.type === r.type && x.amount === r.amount && RP.norm(x.title) === RP.norm(r.title));
    if (dupBatch && r.amount) return;
    const dupDb = date && db.txs.some((t) => t.date === date && t.type === r.type && t.amount === r.amount && (RP.norm(t.orig || t.memo || '') === RP.norm(r.title) || RP.norm(t.memo || '') === RP.norm(r.title)));
    const orig = r.title;
    const alias = (db.aliases || {})[RP.norm(orig)];
    const it = {
      ...r, title: alias || orig, orig, remember: true, date, img: imgId, dup: !!dupDb,
      on: r.kind !== 'move' && !dupDb && r.amount > 0,
    };
    // 고정 탭에 등록된 항목이면 연결, 아니면 구독 서비스로 보이면 등록 토글 제공
    const f = r.kind !== 'move' && findFixed(it);
    if (f) { it.fixedId = f.id; it.cat = f.cat; }
    else if (r.type === 'expense' && r.kind !== 'move' && (isPresetFixed(it.title) || isPresetFixed(orig))) { it.canFix = true; it.makeFixed = false; }
    it.catGuess = it.cat; it.catRemember = true;           // 카테고리를 바꾸면 "다음에도" 토글
    const rv = (db.rvLearn || {})[RP.norm(orig)];          // 예비비로 기억해둔 가맹점
    if (rv && r.type === 'expense' && (db.reserves || []).some((x) => x.id === rv)) it.reserve = rv;
    // 결제수단 이름 (카드/계좌) — "카카오페이 머니 → 송금" 이면 앞부분
    it.via = (r.sub || '').split('→')[0].trim();
    items.push(it);
  }

  /* ----- 총무 정산 감지 ----- */
  function runSettle() {
    const fb = $('#scanDate').value || ymd(new Date());
    const from = (() => { const d = new Date(); d.setDate(d.getDate() - 30); return ymd(d); })();
    const manualSugs = sugs.filter((g) => g.kind === 'manual');
    const bound = new Set(manualSugs.flatMap((g) => [...g.expKeys, ...g.incKeys]));
    const entries = [];
    items.forEach((x, i) => {
      if (x.dup || !x.amount || bound.has('s' + i)) return;
      entries.push({ key: 's' + i, type: x.type, amount: x.amount, date: x.date || fb, name: x.title.trim() || x.orig, kind: x.kind, cat: x.cat });
    });
    db.txs.forEach((t) => {
      if (t.date < from || t.settle?.status === 'done' || t.settledInto) return;
      entries.push({ key: 'd' + t.id, type: t.type, amount: t.settle ? t.settle.total : t.amount, date: t.date, name: t.memo, kind: t.recur ? 'move' : t.type, cat: t.cat, settled: !!t.settle });
    });
    const pendings = db.txs.filter((t) => t.settle?.status === 'pending' && !t.settle.manual && t.date >= from)
      .map((t) => ({ key: 'd' + t.id, date: t.date, name: t.memo, settle: t.settle }));
    sugs = [...manualSugs, ...Settle.detect(entries, pendings).map((g) => Object.assign(g, sugMemo[g.id] || {}))];
    renderSettle(); renderItems(); updateSaveBtn();
  }
  function itemOf(key) { return key[0] === 's' ? items[Number(key.slice(1))] : null; }
  // 직접 묶은 정산 → Settle.manual 결과
  function manualOf(g) {
    const fb = $('#scanDate').value || ymd(new Date());
    const exps = g.expKeys.map((k) => { const x = itemOf(k); return { key: k, amount: x.amount, part: { id: uid(), type: 'expense', amount: x.amount, cat: x.cat, date: x.date || fb, pay: x.pay || '기타', memo: x.title.trim() || x.orig, orig: x.orig, src: 'ocr', ...(x.via ? { via: x.via } : {}) } }; });
    const incs = g.incKeys.map((k) => { const x = itemOf(k); return { name: x.title.trim() || x.orig, amount: x.amount, date: x.date || fb,
      ...(x.type === 'expense' ? { part: { id: uid(), type: 'expense', amount: x.amount, cat: x.cat, date: x.date || fb, pay: x.pay || '기타', memo: x.title.trim() || x.orig, orig: x.orig, src: 'ocr' } } : {}) }; });
    return Settle.manual(exps, incs, g.owedLeft);
  }
  function roles() { // 캡처 항목별 정산 역할
    const r = {};
    sugs.filter((g) => g.kind === 'manual').forEach((g) => {
      const m = manualOf(g);
      r[m.main.key] = { role: 'exp', settle: m.settle };
      g.expKeys.filter((k) => k !== m.main.key).forEach((k) => (r[k] = { role: 'part', name: itemOf(m.main.key).title }));
      g.incKeys.forEach((k) => (r[k] = { role: 'inc', name: itemOf(m.main.key).title }));
    });
    sugs.filter((g) => g.state === 'yes' && g.kind !== 'manual').forEach((g) => {
      const { take, settle } = Settle.resolve(g);
      if (g.exp.key[0] === 's') r[g.exp.key] = { role: 'exp', settle };
      take.forEach((x) => { if (x.key[0] === 's') r[x.key] = { role: 'inc', name: g.exp.name }; });
    });
    return r;
  }
  function amtRange(take) {
    const v = take.map((x) => x.amount); if (!v.length) return '0';
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? won(lo) : `${won(lo)}~${won(hi)}`;
  }
  function renderSettle() {
    $('#scanSettle').innerHTML = sugs.map((g) => {
      if (g.kind === 'manual') {
        const m = manualOf(g), st = m.settle;
        return `<div class="st-card yes" data-sid="${g.id}">
          <b>🤝 직접 묶은 정산 · ${esc(itemOf(m.main.key).title)}${g.expKeys.length > 1 ? ` 외 ${g.expKeys.length - 1}건` : ''}</b>
          <small>지출 ${won(st.total)} − 입금 ${g.incKeys.length}건 ${won(st.received.reduce((a, r) => a + r.amount, 0))}${st.owedLeft ? ` − 받을 돈 ${won(st.owedLeft)}` : ''}</small>
          <small class="st-res">→ 내 지출 ${won(Settle.cost(st))}원${st.status === 'pending' ? ' · 정산 중' : ''}</small>
          <div class="st-act"><span class="ok">✓ 묶었어요</span><button class="btn ghost-s" data-act="unbind">풀기</button></div></div>`;
      }
      const { take, settle } = Settle.resolve(g);
      const names = take.map((x) => x.name).slice(0, 4).join(', ') + (take.length > 4 ? ` 외 ${take.length - 4}명` : '');
      const cost = Settle.cost(settle), owed = Settle.owed(settle);
      if (g.kind === 'fill') {
        return `<div class="st-card ${g.state === 'yes' ? 'yes' : 'no'}" data-sid="${g.id}">
          <b>🤝 ${esc(g.exp.name)} 정산에 입금 ${take.length}건이 들어왔어요</b>
          <small>${esc(names)} · ${settle.status === 'done' ? '정산 완료!' : `받을 돈 ${won(owed)}원 남음`}</small>
          <div class="st-act">${g.state === 'yes' ? '<span class="ok">✓ 채워둘게요</span><button class="btn ghost-s" data-act="no">취소</button>' : '<button class="btn ghost-s" data-act="yes">다시 채우기</button>'}</div></div>`;
      }
      const mid = g.kind === 'new' && settle.status === 'pending'
        ? `내 몫 ${won(cost)}원 · 받을 돈 ${won(owed)}원 (${settle.people - 1 - take.length}명 남음)`
        : `내 지출 ${won(cost)}원만 남기고 입금 ${take.length}건은 수입에서 빼요`;
      const head = settle.status === 'pending'
        ? `${esc(g.exp.name)} ${won(g.exp.amount)}원, ${g.people}명 정산 중인 것 같아요`
        : `${esc(g.exp.name)} ${won(g.exp.amount)}원, ${g.people}명이서 나눈 것 같아요`;
      return `<div class="st-card ${g.state}" data-sid="${g.id}">
        <b>🤝 ${head}</b>
        <small>${amtRange(take)}원 입금 ${take.length}건 · ${esc(names)}</small>
        <div class="st-n">나 포함 <button data-act="minus">−</button><em>${g.people}명</em><button data-act="plus">+</button></div>
        <small class="st-res">→ ${mid}</small>
        <div class="st-act">${g.state === 'yes'
          ? '<span class="ok">✓ 정산으로 처리돼요</span><button class="btn ghost-s" data-act="ask">취소</button>'
          : g.state === 'no' ? '<span class="muted">정산 아님</span><button class="btn ghost-s" data-act="ask">다시 보기</button>'
          : '<button class="btn ghost-s" data-act="no">아니에요</button><button class="btn primary sm" data-act="yes">정산으로 처리</button>'}</div>
      </div>`;
    }).join('');
  }
  $('#scanSettle').addEventListener('click', (e) => {
    const act = e.target.dataset.act; if (!act) return;
    const g = sugs.find((x) => x.id === e.target.closest('.st-card').dataset.sid); if (!g) return;
    if (act === 'unbind') { sugs = sugs.filter((x) => x !== g); runSettle(); return; }
    if (act === 'plus') g.people = Math.min(30, g.people + 1);
    else if (act === 'minus') g.people = Math.max(2, g.people - 1);
    else g.state = act;
    sugMemo[g.id] = { state: g.state, people: g.people };
    renderSettle(); renderItems(); updateSaveBtn();
  });

  /* ----- 🤝 직접 묶기 (캡처 확인 화면): 💳 총 결제 / 💰 받은 돈 두 칸 ----- */
  const pick = { on: false, pay: new Set(), recv: new Set(), bar: null };
  const nbBar = () => (pick.bar ||= makeNbBar($('#scanNb'), $('#scanNbOwed')));
  function renderPickBar() {
    const sum = (set) => [...set].reduce((a, k) => a + (itemOf(k).amount || 0), 0);
    const owed = parseNum($('#scanNbOwed').value);
    nbBar().show({ payAmt: sum(pick.pay), payN: pick.pay.size, recvAmt: sum(pick.recv), recvN: pick.recv.size, owed });
    $('#scanNbDone').disabled = !(pick.pay.size && (pick.recv.size || owed));
  }
  function setPick(v) {
    pick.on = v; pick.pay.clear(); pick.recv.clear(); $('#scanNbOwed').value = '';
    $('#scanSheet').classList.toggle('nb-mode', v);
    $('#scanNb').hidden = !v; $('#scanPick').classList.toggle('on', v);
    if (v) { nbBar().setSlot('pay'); renderPickBar(); }
    renderItems();
  }
  $('#scanPick').onclick = () => { if (!busy && items.length) setPick(!pick.on); };
  $('#scanNbCancel').onclick = () => setPick(false);
  $('#scanNbOwed').addEventListener('input', renderPickBar);
  $('#scanList').addEventListener('click', (e) => {
    if (!pick.on) return;
    const w = e.target.closest('.sc-wrap'); if (!w) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const k = 's' + w.dataset.i, x = itemOf(k);
    if (pick.pay.has(k)) pick.pay.delete(k);
    else if (pick.recv.has(k)) pick.recv.delete(k);
    else {
      if (roles()[k]) return toast('이미 정산에 묶인 줄이에요. 위 카드에서 먼저 풀어주세요');
      if (!x.amount) return toast('금액을 먼저 입력해주세요');
      // 입금은 항상 받은 돈, 지출은 지금 고른 칸으로
      (x.type === 'income' || nbBar().slot === 'recv' ? pick.recv : pick.pay).add(k);
    }
    renderItems(); renderPickBar();
  }, true);
  $('#scanNbDone').onclick = () => {
    const exps = [...pick.pay], incs = [...pick.recv], Z = parseNum($('#scanNbOwed').value);
    const used = new Set([...exps, ...incs]);
    sugs = sugs.filter((g) => g.kind === 'manual' ? true : !(used.has(g.exp.key) || (g.group || []).some((x) => used.has(x.key))));
    sugs.unshift({ id: 'm' + Date.now(), kind: 'manual', state: 'yes', expKeys: exps, incKeys: incs, owedLeft: Z });
    setPick(false); runSettle(); toast('묶었어요. 저장하면 반영돼요');
  };
  $('#scanCancel').addEventListener('click', () => pick.on && setPick(false));

  const activeGoals = () => (db.goals || []).filter((g) => goalSaved(g) < g.target);
  function catOptions(type, sel) {
    return db.cats[type].map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
  }
  function renderItems() {
    if (!items.length) {
      $('#scanList').innerHTML = busy ? '' : `<div class="scan-empty">거래 내역을 찾지 못했어요.<br>토스 소비 내역 화면을 캡처해서 올려주세요.</div>`;
      return;
    }
    const R = roles();
    $('#scanList').innerHTML = items.map((x, i) => {
      const role = R['s' + i];
      if (!db.cats[x.type].some((c) => c.id === x.cat)) x.cat = db.cats[x.type].find((c) => /etc/.test(c.id))?.id || db.cats[x.type][0].id;
      const tags = [];
      if (x.kind === 'move') tags.push('<span class="tag">충전·내 계좌 이동</span>');
      if (x.fixedId) tags.push('<span class="tag fx-tag">📌 고정</span>');
      const rvx = x.reserve && (db.reserves || []).find((y) => y.id === x.reserve);
      if (rvx) tags.push(`<span class="tag rv-tag">${esc(rvx.emoji || '🧧')} 예비비·${esc(rvx.name)}</span>`);
      if (x.dup) tags.push('<span class="tag w">이미 있음</span>');
      if (x.warn) tags.push(`<span class="tag w">${esc(x.warn)}</span>`);
      if (role?.role === 'exp') tags.push(`<span class="tag st-tag">🤝 ${role.settle.people}명 정산 · 원래 ${won(x.amount)}</span>`);
      if (role?.role === 'inc') tags.push(`<span class="tag st-tag">🤝 ${esc(role.name)} 정산 입금</span>`);
      const canSpread = x.type === 'expense' && x.kind !== 'move' && !role && x.amount > 0 && (['food', 'life'].includes(x.cat) || /마트|이마트|홈플러스|롯데마트|코스트코|노브랜드|식자재|정육|청과|하나로|컬리|더프레시|트레이더스/.test(x.title));
      if (canSpread && !x.spread) tags.unshift('<button class="spb">📅 나누기</button>');
      if (role?.role === 'part') tags.push(`<span class="tag st-tag">🤝 ${esc(role.name)} 정산에 포함</span>`);
      const d = x.date ? `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))} · ` : '';
      const renamed = x.title.trim() && x.title.trim() !== x.orig;
      const on = role ? role.role === 'exp' : x.on;
      const picked = !pick.on ? '' : pick.pay.has('s' + i) ? 'nb-pay' : pick.recv.has('s' + i) ? 'nb-recv' : '';
      const lock = role ? 'disabled' : '';
      const shown = role?.role === 'exp' ? Settle.cost(role.settle) : x.amount;
      return `<div class="sc-wrap ${role ? 'st-' + role.role : ''} ${picked}" data-i="${i}" ${picked ? `data-nb="${picked === 'nb-pay' ? '결제' : '받음'}"` : ''}><div class="sc ${on ? '' : 'off'}" data-i="${i}">
        <input type="checkbox" class="ck" ${on ? 'checked' : ''} ${lock}>
        <div class="mid"><input class="t" value="${esc(x.title)}"><small>${tags.join('')}${d}${esc(x.sub)}</small></div>
        <select class="cat">${catOptions(x.type, x.cat)}</select>
        <div class="amt"><button class="sg ${x.type === 'income' ? 'inc' : ''}">${x.type === 'income' ? '+' : '−'}</button><input class="am" inputmode="numeric" value="${shown ? won(shown) : ''}" placeholder="금액" ${lock}></div>
      </div>
      <div class="name-toggle" ${renamed ? '' : 'hidden'}>
        <label class="switch sm"><input type="checkbox" class="rm" ${x.remember ? 'checked' : ''}><span></span></label>
        <div><b class="rmt">다음에도 "${esc(x.title.trim())}"(으)로</b><small>원래: ${esc(x.orig)}</small></div>
      </div>
      ${x.kind === 'move' && activeGoals().length ? `<div class="name-toggle goal-pick">
        <span class="gp-ic">🎯</span>
        <div><b>저축 목표에 넣기</b><small>내 계좌·적금으로 옮긴 돈이면 선택</small></div>
        <select class="gsel"><option value="">안 넣음</option>${activeGoals().map((g) => `<option value="${g.id}" ${x.goal === g.id ? 'selected' : ''}>${esc(g.emoji || '🎯')} ${esc(g.name)}</option>`).join('')}</select>
      </div>` : ''}
      <div class="name-toggle cat-tg" ${x.cat !== x.catGuess ? '' : 'hidden'}>
        <label class="switch sm"><input type="checkbox" class="cr" ${x.catRemember ? 'checked' : ''}><span></span></label>
        <div><b class="crt">다음에도 "${esc(x.title.trim())}"은(는) ${esc(catOf(x.type, x.cat).name)}(으)로</b><small>캡처할 때 자동으로 분류해요</small></div>
      </div>
      ${x.spread ? `<div class="sp-row">
        <span>📅</span><input type="date" class="spf" value="${x.spread.from}"><span>~</span><input type="date" class="spt" value="${x.spread.to}">
        <small class="spc">${spreadCalcText(x.amount, x.spread.from, x.spread.to)}</small><button class="spx">해제</button>
      </div>` : ''}
      ${x.canFix ? `<div class="name-toggle">
        <label class="switch sm"><input type="checkbox" class="mf" ${x.makeFixed ? 'checked' : ''}><span></span></label>
        <div><b>📌 고정 지출로 등록</b><small>매월 ${x.date ? Number(x.date.slice(8)) : '?'}일 결제로 고정 탭에 추가</small></div>
      </div>` : ''}</div>`;
    }).join('');
  }
  function updateSaveBtn() {
    const R = roles();
    const n = items.filter((x, i) => (R['s' + i] ? R['s' + i].role === 'exp' : x.on || (x.goal && x.amount > 0))).length
      + sugs.filter((g) => g.kind !== 'manual' && g.state === 'yes' && g.exp.key[0] === 'd').length;
    const b = $('#scanSave');
    b.disabled = busy || !n;
    b.textContent = n ? `${n}건 추가하기` : '추가하기';
    if (!busy && items.length) setStatus(`${items.length}건 찾았어요 · ${n}건 선택됨`);
  }

  $('#scanList').addEventListener('input', (e) => {
    const row = e.target.closest('.sc'); if (!row) return;
    const x = items[row.dataset.i];
    if (e.target.classList.contains('t')) {
      x.title = e.target.value;
      const wrap = row.closest('.sc-wrap'), tg = wrap.querySelector('.name-toggle');
      const name = x.title.trim();
      tg.hidden = !(name && name !== x.orig);
      wrap.querySelector('.rmt').textContent = `다음에도 "${name}"(으)로`;
    }
    if (e.target.classList.contains('am')) {
      const n = parseNum(e.target.value); x.amount = n; e.target.value = n ? won(n) : '';
      if (n && !x.on && x.kind !== 'move' && !x.dup) { x.on = true; row.classList.remove('off'); row.querySelector('.ck').checked = true; }
      x.warn = '';
      updateSaveBtn();
    }
  });
  $('#scanList').addEventListener('change', (e) => {
    if (e.target.classList.contains('rm')) { items[e.target.closest('.sc-wrap').dataset.i].remember = e.target.checked; return; }
    if (e.target.classList.contains('gsel')) { items[e.target.closest('.sc-wrap').dataset.i].goal = e.target.value; updateSaveBtn(); return; }
    if (e.target.classList.contains('spf') || e.target.classList.contains('spt')) {
      const w = e.target.closest('.sc-wrap'), x = items[w.dataset.i];
      x.spread = { from: w.querySelector('.spf').value, to: w.querySelector('.spt').value };
      w.querySelector('.spc').textContent = spreadCalcText(x.amount, x.spread.from, x.spread.to); return;
    }
    if (e.target.classList.contains('cr')) { items[e.target.closest('.sc-wrap').dataset.i].catRemember = e.target.checked; return; }
    if (e.target.classList.contains('mf')) { items[e.target.closest('.sc-wrap').dataset.i].makeFixed = e.target.checked; return; }
    const row = e.target.closest('.sc'); if (!row) return;
    const x = items[row.dataset.i];
    if (e.target.classList.contains('ck')) { x.on = e.target.checked; row.classList.toggle('off', !x.on); updateSaveBtn(); }
    if (e.target.classList.contains('cat')) {
      x.cat = e.target.value;
      const wrap = row.closest('.sc-wrap'), tg = wrap.querySelector('.cat-tg');
      tg.hidden = x.cat === x.catGuess;
      wrap.querySelector('.crt').textContent = `다음에도 "${x.title.trim()}"은(는) ${catOf(x.type, x.cat).name}(으)로`;
    }
    if (e.target.classList.contains('am')) runSettle();
  });
  $('#scanList').addEventListener('click', (e) => {
    const w = e.target.closest('.sc-wrap');
    if (w && e.target.classList.contains('spb')) {
      const x = items[w.dataset.i], d = x.date || $('#scanDate').value || ymd(new Date());
      x.spread = { from: d, to: dsAdd(d, 2) }; renderItems(); return;
    }
    if (w && e.target.classList.contains('spx')) { delete items[w.dataset.i].spread; renderItems(); return; }
    if (!e.target.classList.contains('sg')) return;
    const x = items[e.target.closest('.sc-wrap').dataset.i];
    x.type = x.type === 'income' ? 'expense' : 'income';
    x.cat = x.type === 'income' ? 'ietc' : 'etc';
    if (x.kind === 'move') x.kind = x.type;
    runSettle();
  });

  $('#scanBtn').onclick = () => { if (!busy) $('#scanFile').click(); };
  $('#scanMore').onclick = () => { if (!busy) $('#scanFile').click(); };
  $('#scanFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; handleFiles(fs); };
  $('#scanCancel').onclick = () => { if (!busy) { items = []; sugs = []; closeSheets(); } };
  $('#scanSave').onclick = () => {
    const fallback = $('#scanDate').value || ymd(new Date());
    // 정산 적용: 입금은 빼고, 지출은 내가 낸 돈만
    let settledN = 0;
    sugs.filter((g) => g.kind === 'manual').forEach((g) => {
      const m = manualOf(g); settledN++;
      const x = itemOf(m.main.key); x.on = true; x.settle = m.settle;
      [...g.expKeys.filter((k) => k !== m.main.key), ...g.incKeys].forEach((k) => { const it = itemOf(k); it.on = false; it.goal = ''; });
    });
    sugs.filter((g) => g.state === 'yes' && g.kind !== 'manual').forEach((g) => {
      const { take, settle } = Settle.resolve(g);
      settledN++;
      if (g.exp.key[0] === 's') { const x = itemOf(g.exp.key); x.on = true; x.settle = settle; }
      else {
        const t = db.txs.find((y) => 'd' + y.id === g.exp.key);
        if (t) { t.settle = settle; t.amount = Settle.cost(settle); }
      }
      take.forEach((x) => {
        if (x.key[0] === 's') { const it = itemOf(x.key); it.on = false; it.goal = ''; }
        else db.txs = db.txs.filter((y) => 'd' + y.id !== x.key);
      });
    });
    const chosen = items.filter((x) => x.on && x.amount > 0);
    const toGoal = items.filter((x) => x.goal && x.amount > 0);
    if (!chosen.length && !toGoal.length && !settledN) return toast('추가할 항목을 선택하세요');
    toGoal.forEach((x) => {
      const g = (db.goals || []).find((y) => y.id === x.goal);
      if (g) addGoalLog(g, x.amount, x.date || fallback, x.title.trim(), 'ocr');
    });
    db.learned ||= {};
    const t0 = Date.now();
    chosen.forEach((x, i) => {
      const date = x.date || fallback;
      const name = x.title.trim() || x.orig;
      let recur = x.fixedId;
      if (x.canFix && x.makeFixed) {
        const p = presetOf(name) || presetOf(x.orig) || {};
        recur = uid();
        db.recurs.push({ id: recur, type: 'expense', memo: name, emoji: p.emoji || '', amount: x.amount, cat: x.cat, cycle: 'month', month: 0,
          day: Number(date.slice(8)), pay: x.pay === '기타' ? '카드' : x.pay, start: date, auto: false, active: true, since: date.slice(0, 7), done: [] });
      }
      db.txs.push({ id: uid(), ts: t0 + (chosen.length - i), /* 캡처 위쪽이 최신 */ type: x.type, amount: x.settle ? Settle.cost(x.settle) : x.amount, ...(x.settle ? { settle: x.settle } : {}), cat: x.cat, date, pay: x.pay || '기타', memo: name, orig: x.orig, src: 'ocr', ...(recur ? { recur } : {}), ...(x.via ? { via: x.via } : {}), ...(x.reserve && x.type === 'expense' ? { reserve: x.reserve } : {}), ...(x.spread && x.spread.to > x.spread.from && x.type === 'expense' ? { spread: x.spread } : {}) });
      const k = RP.norm(x.orig);
      if (k && x.kind !== 'move' && x.cat !== x.catGuess && x.catRemember) db.learned[k] = x.cat; // 토글 켜고 바꾼 경우만 기억
      // 이름 바꾸기 기억 (토글)
      db.aliases ||= {};
      if (name !== x.orig && x.remember) db.aliases[k] = name;
      else if (db.aliases[k] && (name === x.orig || !x.remember)) delete db.aliases[k];
    });
    save();
    const last = (chosen[chosen.length - 1] || toGoal[0] || {}).date || fallback;
    const [y, m] = last.split('-').map(Number);
    view.y = y; view.m = m - 1;
    items = [];
    closeSheets(); render(); haptic('MEDIUM');
    const parts = [chosen.length && `${chosen.length}건 추가`, settledN && `정산 ${settledN}건`, toGoal.length && `저축 ${toGoal.length}건`].filter(Boolean);
    toast(parts.join(' · ') + ' 완료');
  };

  // 다른 앱에서 공유로 들어오는 경우 등을 위해 노출
  window.scanFiles = handleFiles;
})();
