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
  function loadScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  }
  async function getTess(onProgress) {
    if (tessWorker) return tessWorker;
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js');
    tessWorker = await Tesseract.createWorker('kor+eng', 1, {
      logger: (m) => { if (m.status && m.progress != null) onProgress(m); },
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
    if (!$('#scanSheet').classList.contains('on')) { items = []; $('#scanDate').value = ymd(new Date()); openSheet($('#scanSheet')); }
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
    items.push(it);
  }

  const activeGoals = () => (db.goals || []).filter((g) => goalSaved(g) < g.target);
  function catOptions(type, sel) {
    return db.cats[type].map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
  }
  function renderItems() {
    if (!items.length) {
      $('#scanList').innerHTML = busy ? '' : `<div class="scan-empty">거래 내역을 찾지 못했어요.<br>토스 소비 내역 화면을 캡처해서 올려주세요.</div>`;
      return;
    }
    $('#scanList').innerHTML = items.map((x, i) => {
      if (!db.cats[x.type].some((c) => c.id === x.cat)) x.cat = db.cats[x.type].find((c) => /etc/.test(c.id))?.id || db.cats[x.type][0].id;
      const tags = [];
      if (x.kind === 'move') tags.push('<span class="tag">충전·내 계좌 이동</span>');
      if (x.fixedId) tags.push('<span class="tag fx-tag">📌 고정</span>');
      if (x.dup) tags.push('<span class="tag w">이미 있음</span>');
      if (x.warn) tags.push(`<span class="tag w">${esc(x.warn)}</span>`);
      const d = x.date ? `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))} · ` : '';
      const renamed = x.title.trim() && x.title.trim() !== x.orig;
      return `<div class="sc-wrap" data-i="${i}"><div class="sc ${x.on ? '' : 'off'}" data-i="${i}">
        <input type="checkbox" class="ck" ${x.on ? 'checked' : ''}>
        <div class="mid"><input class="t" value="${esc(x.title)}"><small>${tags.join('')}${d}${esc(x.sub)}</small></div>
        <select class="cat">${catOptions(x.type, x.cat)}</select>
        <div class="amt"><button class="sg ${x.type === 'income' ? 'inc' : ''}">${x.type === 'income' ? '+' : '−'}</button><input class="am" inputmode="numeric" value="${x.amount ? won(x.amount) : ''}" placeholder="금액"></div>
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
      ${x.canFix ? `<div class="name-toggle">
        <label class="switch sm"><input type="checkbox" class="mf" ${x.makeFixed ? 'checked' : ''}><span></span></label>
        <div><b>📌 고정 지출로 등록</b><small>매월 ${x.date ? Number(x.date.slice(8)) : '?'}일 결제로 고정 탭에 추가</small></div>
      </div>` : ''}</div>`;
    }).join('');
  }
  function updateSaveBtn() {
    const n = items.filter((x) => x.on || (x.goal && x.amount > 0)).length;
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
    if (e.target.classList.contains('mf')) { items[e.target.closest('.sc-wrap').dataset.i].makeFixed = e.target.checked; return; }
    const row = e.target.closest('.sc'); if (!row) return;
    const x = items[row.dataset.i];
    if (e.target.classList.contains('ck')) { x.on = e.target.checked; row.classList.toggle('off', !x.on); updateSaveBtn(); }
    if (e.target.classList.contains('cat')) x.cat = e.target.value;
  });
  $('#scanList').addEventListener('click', (e) => {
    if (!e.target.classList.contains('sg')) return;
    const x = items[e.target.closest('.sc-wrap').dataset.i];
    x.type = x.type === 'income' ? 'expense' : 'income';
    x.cat = x.type === 'income' ? 'ietc' : 'etc';
    if (x.kind === 'move') x.kind = x.type;
    renderItems();
  });

  $('#scanBtn').onclick = () => { if (!busy) $('#scanFile').click(); };
  $('#scanMore').onclick = () => { if (!busy) $('#scanFile').click(); };
  $('#scanFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; handleFiles(fs); };
  $('#scanCancel').onclick = () => { if (!busy) { items = []; closeSheets(); } };
  $('#scanSave').onclick = () => {
    const fallback = $('#scanDate').value || ymd(new Date());
    const chosen = items.filter((x) => x.on && x.amount > 0);
    const toGoal = items.filter((x) => x.goal && x.amount > 0);
    if (!chosen.length && !toGoal.length) return toast('추가할 항목을 선택하세요');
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
      db.txs.push({ id: uid(), ts: t0 + (chosen.length - i), /* 캡처 위쪽이 최신 */ type: x.type, amount: x.amount, cat: x.cat, date, pay: x.pay || '기타', memo: name, orig: x.orig, src: 'ocr', ...(recur ? { recur } : {}) });
      const k = RP.norm(x.orig);
      if (k && x.kind !== 'move') db.learned[k] = x.cat; // 다음에 같은 가맹점은 이 카테고리로
      // 이름 바꾸기 기억 (토글)
      db.aliases ||= {};
      if (name !== x.orig && x.remember) db.aliases[k] = name;
      else if (db.aliases[k] && (name === x.orig || !x.remember)) delete db.aliases[k];
    });
    save();
    const last = (chosen[chosen.length - 1] || toGoal[0]).date || fallback;
    const [y, m] = last.split('-').map(Number);
    view.y = y; view.m = m - 1;
    items = [];
    closeSheets(); render(); haptic('MEDIUM');
    toast(chosen.length ? `${chosen.length}건 추가했어요${toGoal.length ? ` · 저축 ${toGoal.length}건` : ''}` : `저축 목표에 ${toGoal.length}건 넣었어요`);
  };

  // 다른 앱에서 공유로 들어오는 경우 등을 위해 노출
  window.scanFiles = handleFiles;
})();
