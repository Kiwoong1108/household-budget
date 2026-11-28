/* 캡처(토스 소비내역 등) OCR 결과 → 거래 목록 변환기
 * 입력: lines = [{ text, l, t, r, b }]  (이미지 픽셀 좌표), W = 이미지 너비
 * 출력: [{ title, sub, amount, type, kind, cat, pay, date, warn }]
 *   kind: 'expense' | 'income' | 'send'(송금) | 'move'(충전·내 계좌 이동 → 기본 제외)
 */
(function (root) {
  'use strict';
  const HANGUL = /[가-힣]/;

  // Tesseract는 "카 카 오 페 이"처럼 글자마다 띄우는 경우가 있어 붙여줌
  function tidy(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    // 한 글자씩 3개 이상 띄어진 구간("카 카 오")은 붙이기
    s = s.replace(/(^|\s)([가-힣](?:\s[가-힣]){2,})(?=\s|$)/g, (m, a, b) => a + b.replace(/\s/g, ''));
    // 그 뒤에 남은 "카카오 페이" 같은 짧은 조각 이어붙이기 (1글자 조각만)
    s = s.replace(/([가-힣]{2,})\s([가-힣])(?=\s|$)/g, '$1$2');
    return s.replace(/\s*[>›»→]\s*/g, ' → ').trim();
  }
  const norm = (s) => String(s || '').replace(/[\s\-_.·]/g, '').toLowerCase();

  // 금액: "-13,000원", "+117원", "-10,0007!"(OCR 오인식) 등
  const AMOUNT_RE = /^([+\-−–—~]?)\s*(\d{1,3}(?:[,.]\d{3})+|\d{2,8})\s*(원|웬|윈|운|원.|7!|21|2)?$/;
  function parseAmount(text) {
    const t = text.replace(/\s/g, '');
    const m = t.match(AMOUNT_RE);
    if (!m) return null;
    const hasWon = !!m[3];
    const sign = m[1];
    if (!sign && !hasWon) return null; // "15건", 버튼 잡음 등 제외
    const v = Number(m[2].replace(/[,.]/g, ''));
    if (!v) return null;
    return { value: v, sign: sign === '+' ? '+' : sign ? '-' : '' };
  }

  // 날짜 헤더: "28일 토요일", "오늘", "어제", "11월 28일"
  function parseDateHeader(text, today) {
    const t = text.replace(/\s/g, '');
    const d0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (/^오늘/.test(t)) return d0;
    if (/^어제/.test(t)) return new Date(d0.getTime() - 864e5);
    let m = t.match(/^(?:(\d{1,2})월)?(\d{1,2})일([월화수목금토일]요일)?/);
    if (!m || (!m[1] && !m[3])) return null;
    const day = Number(m[2]);
    let month = m[1] ? Number(m[1]) - 1 : today.getMonth();
    let year = today.getFullYear();
    let d = new Date(year, month, day);
    if (d > d0) d = m[1] ? new Date(year - 1, month, day) : new Date(year, month - 1, day);
    return d;
  }

  const SKIP_RE = /캐시백가능|캐쉬백가능|받기$|^\d+건$|평소보다|소비내역|^전체$|^지출$|^수입$/;
  const SUB_HINT = /카드|계좌|은행|머니|→|송금|체크|페이|뱅크|증권|포인트/;

  // 카테고리 추정 (지출)
  const CAT_RULES = [
    ['cafe', /커피|카페|스타벅스|투썸|메가엠지씨|메가커피|컴포즈|빽다방|이디야|폴바셋|할리스|공차|파스쿠찌|매머드|더벤티|베이커리|파리바게뜨|뚜레쥬르|던킨|배스킨/],
    ['food', /식당|국밥|치킨|피자|버거|맥도날드|롯데리아|맘스터치|김밥|분식|해장|족발|보쌈|배달의민족|배민|요기요|쿠팡이츠|떡볶이|마라|초밥|스시|라멘|돈까스|고기|삼겹|곱창|짜장|반점|도시락|한솥|본죽|서브웨이|kfc|bbq|bhc|교촌|굽네|식권|학식|푸드/],
    ['life', /gs25|gs더프레시|cu|씨유|세븐일레븐|7eleven|이마트24|emart24|편의점|다이소|이마트|홈플러스|롯데마트|코스트코|노브랜드|마트|세탁|코인빨래|미용실|헤어/],
    ['trans', /택시|카카오t|티머니|코레일|srt|버스|지하철|교통|주유|주차|쏘카|그린카|따릉이|킥보드|고속도로|하이패스/],
    ['shop', /쿠팡|무신사|11번가|g마켓|지마켓|옥션|지그재그|에이블리|올리브영|유니클로|자라|29cm|ssg|오늘의집|알리|테무|아마존|스토어/],
    ['phone', /skt|sk텔레콤|kt|lgu|유플러스|알뜰폰|통신/],
    ['hobby', /cgv|메가박스|롯데시네마|넷플릭스|netflix|유튜브|youtube|스포티파이|멜론|지니|pc방|피시방|노래방|코인노래|스팀|steam|닌텐도|플레이스테이션|게임|볼링|당구|교보문고|yes24|알라딘|영풍/],
    ['health', /약국|병원|의원|치과|한의원|안과|피부과|정형외과|내과/],
    ['house', /관리비|월세|전기요금|가스|수도|한전/],
  ];
  function guessCat(title, learned) {
    const n = norm(title);
    if (learned && learned[n]) return learned[n];
    for (const [cat, re] of CAT_RULES) if (re.test(n)) return cat;
    return null;
  }
  function guessPay(sub) {
    const n = norm(sub);
    if (/카드/.test(n)) return '카드';
    if (/계좌|은행|뱅크/.test(n)) return '계좌이체';
    return '기타';
  }
  const looksLikePerson = (title) => /^[가-힣]{2,4}$/.test(norm(title));

  function classify(title, sub, sign, learnedCat) {
    const nt = norm(title), ns = norm(sub);
    // 충전: 은행 → 페이머니 (내 돈 이동이라 지출 아님)
    if (/충전|중전|층전/.test(nt) || /→.*(머니|페이|포인트)$/.test(sub.replace(/\s/g, '')) && !/송금/.test(nt)) {
      return 'move';
    }
    // 내 계좌 → 내 계좌
    if (/^내.*→.*내/.test(sub.replace(/\s/g, '')) || /^내계좌|내통장|계좌간이체|저축|적금|비상금/.test(nt)) return 'move';
    if (sign === '+') return 'income';
    if (/송금|이체/.test(nt) || /→송금/.test(ns)) return 'send';
    if (learnedCat === 'send') return 'send';
    if (learnedCat || guessCat(title)) return 'expense';
    if (looksLikePerson(title) && /계좌|은행|뱅크|머니/.test(ns)) return 'send';
    return 'expense';
  }

  function incomeCat(title) {
    const n = norm(title);
    if (/캐시백|캐쉬백|포인트|이자|환급|리워드|적립/.test(n)) return 'bonus';
    if (/급여|월급|월급여|salary/.test(n)) return 'salary';
    if (/알바|아르바이트|근로/.test(n)) return 'parttime';
    return 'ietc';
  }

  function parse(lines, W, opts = {}) {
    const today = opts.today || new Date();
    const learned = opts.learned || {};
    const ls = lines
      .map((x) => ({ ...x, text: tidy(x.text) }))
      .filter((x) => x.text)
      .sort((a, b) => a.t - b.t || a.l - b.l);
    if (!ls.length) return [];

    // 날짜 헤더
    const headers = [];
    ls.forEach((x) => { const d = parseDateHeader(x.text, today); if (d) { headers.push({ y: x.t, date: d }); x.used = true; } });

    const amounts = [], lefts = [];
    ls.forEach((x) => {
      if (x.used) return;
      const cx = (x.l + x.r) / 2;
      const amt = x.l > W * 0.45 ? parseAmount(x.text) : null;
      if (amt) amounts.push({ ...x, amt });
      else if (x.l < W * 0.5 && !SKIP_RE.test(x.text.replace(/\s/g, '')) && /[가-힣a-z0-9]/i.test(x.text) && x.text.replace(/\s/g, '').length >= 2 && cx < W * 0.75) lefts.push(x);
    });

    const h = (x) => Math.max(1, x.b - x.t);
    const dateFor = (y) => { let d = null; headers.forEach((hd) => { if (hd.y <= y) d = hd.date; }); return d; };
    const rows = [];

    // 금액 기준으로 제목(같은 줄) + 부제(바로 아래 줄) 찾기
    amounts.forEach((a) => {
      const ay = (a.t + a.b) / 2;
      let best = null, bestD = Infinity;
      lefts.forEach((x) => {
        if (x.taken) return;
        const d = Math.abs((x.t + x.b) / 2 - ay);
        if (d < h(a) * 1.3 && d < bestD) { best = x; bestD = d; }
      });
      if (!best) return;
      best.taken = true;
      let sub = null;
      lefts.forEach((x) => {
        if (x.taken || sub) return;
        const gap = x.t - best.b;
        if (gap >= -h(best) * 0.3 && gap < h(best) * 1.6) sub = x;
      });
      if (sub) sub.taken = true;
      rows.push({ y: best.t, title: best.text, sub: sub ? sub.text : '', amt: a.amt });
    });

    // 금액을 못 읽은 줄: 제목 + 부제(카드/계좌 등) 패턴이면 금액 없이 추가
    for (let i = 0; i < lefts.length - 1; i++) {
      const x = lefts[i], y = lefts[i + 1];
      if (x.taken || y.taken) continue;
      const okTitle = HANGUL.test(x.text) && !/^내\s|은행|계좌|카드|→/.test(x.text);
      if (okTitle && SUB_HINT.test(y.text) && y.t - x.b < h(x) * 1.6) {
        x.taken = y.taken = true;
        rows.push({ y: x.t, title: x.text, sub: y.text, amt: null });
      }
    }

    rows.sort((a, b) => a.y - b.y);
    return rows.map((r) => {
      const sign = r.amt ? r.amt.sign : '';
      const kind = classify(r.title, r.sub, sign, learned[norm(r.title)]);
      const type = kind === 'income' ? 'income' : 'expense';
      let cat;
      if (kind === 'income') cat = incomeCat(r.title);
      else if (kind === 'send') cat = learned[norm(r.title)] || 'send';
      else cat = guessCat(r.title, learned) || 'etc';
      return {
        title: r.title,
        sub: r.sub,
        amount: r.amt ? r.amt.value : 0,
        type, kind, cat,
        pay: guessPay(r.sub),
        date: dateFor(r.y),
        warn: r.amt ? '' : '금액을 못 읽었어요',
        y: r.y,
      };
    });
  }

  // 같은 이미지를 다른 방식으로 두 번 읽은 결과 합치기 (웹 OCR 보정용)
  function merge(a, b, tol = 30) {
    const out = a.slice();
    b.forEach((r) => {
      const near = out.filter((x) => Math.abs(x.y - r.y) < tol);
      const same = near.find((x) => x.amount === r.amount && x.type === r.type);
      if (same) return;
      const weak = near.find((x) => !x.amount);
      if (weak && r.amount) { out[out.indexOf(weak)] = r; return; }
      if (!near.length && r.amount) out.push(r);
    });
    return out.sort((x, y) => x.y - y.y);
  }

  const api = { parse, merge, tidy, norm, parseAmount, parseDateHeader, guessCat };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ReceiptParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
