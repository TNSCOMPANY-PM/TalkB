// 토크비 랜딩 가이드 글(2026-10-20 · PLAN-talkb-landing-content-20261020 §1 · §2-1 · §3-3 · SQL 191)
//   승인(approved) · 게시(published) 글로 /guide/{slug}/ 와 목록 /guide/ 를 만든다. build-index.mjs 가 부른다.
//   옛 /insights/ 주소는 vercel.json 에서 /guide/ 로 301(2026-10-20 사장 정정).
//   글마다 "숫자로 보기" 그래프(/guide/{slug}/trend.svg · volume.svg)를 노리는 검색어 숫자로 그린다(buildCharts · 숫자 없으면 안 그림).
//   랜딩 갱신은 월 · 목 09:30 두 번(Windows 작업 스케줄러 · scripts/weekly-refresh.mjs) · 가이드 글 자동 초안은 TalkB-app 크론이 월 · 목 07:00.
//
//   CLI
//     node scripts/build-posts.mjs                 · 기본 --dry: data/guide-posts.json 기준으로 "게시로 바꿀 글"만 보여 준다(DB 안 바꿈)
//     node scripts/build-posts.mjs --commit-status · weekly-refresh.mjs 가 git push 성공 뒤에만 부른다 · approved → published
//     node scripts/build-posts.mjs --fixture --out <폴더> · 가짜 글로 <폴더>/guide/ 에 렌더(DB 안 읽음 · 저장소에 안 씀)
//
//   검사: 어드민 검사(checks.blockers)를 믿되, 빌드에서 같은 막힘 규칙을 한 번 더 건다(원본 TalkB-app/lib/landing-posts/checks.ts ·
//         저장소 밖 import 금지라 필요한 규칙만 복사) + 후기 글 실명 검사(동의 없으면 매장 실명이 어디에도 있으면 안 됨 · 자동 치환 안 함)
//   걸린 글은 페이지를 만들지 않고 로그만 남긴다. 예전에 만든 페이지가 있으면 지우지 않고 noindex 로 바꿔 둔다.
//   주의 · 정규식이 들어 있어 node -e · sed로 고치지 않는다
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nameAllowed } from "./landing-db.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://talkb.co.kr";
// 10/21 사장 "가이드 말고 콘텐츠로" · /guide/* 는 vercel.json 에서 /content/* 로 301
export const GUIDE_DIR = "content";
// 사장님 이야기(후기 글) · 가이드와 따로 /stories/{업종}/{slug}/ (10/21 사장 "가이드 밑 말고 새로 · 스토리로")
export const STORIES_DIR = "stories";
const MANIFEST = join(ROOT, "data", "guide-posts.json");
// 글쓴이(11/5 사장 "담당자 김정섭 총괄 · 짧은 소개 · 모든 글에") · 사진은 얼굴 중심 원형 · 작게 · 링크 · 확대 없음
//   소개는 사실만(경력 · 연차를 지어 넣지 않는다)
export const WRITER = {
  name: "김정섭", role: "총괄", photo: "/images/team/kim-jeongseop.jpg",
  bio: "식당, 카페, 술집 사장님 가게가 네이버, 구글 검색과 ChatGPT 같은 AI 답에 나오도록 돕는 일을 맡고 있습니다. 글은 토크비가 매주 측정한 실제 ChatGPT 답과 네이버, 구글 공식 안내를 바탕으로 쓰고 직접 확인합니다.",
};
const writerLd = () => ({ "@type": "Person", "@id": `${SITE}/#writer-kim-jeongseop`, name: WRITER.name, jobTitle: WRITER.role, image: `${SITE}${WRITER.photo}`, description: WRITER.bio, worksFor: { "@id": `${SITE}/#org` } });
const writerBox = () => `<aside class="g-writer" aria-label="글쓴이"><img class="g-face g-face-lg" src="${WRITER.photo}" width="56" height="56" alt="${esc(WRITER.name)} ${esc(WRITER.role)}" loading="lazy" decoding="async"><div><p class="g-writer-n">${esc(WRITER.name)} <span>토크비 ${esc(WRITER.role)}</span></p><p class="g-writer-b">${esc(WRITER.bio)}</p></div></aside>`;

// ── 원본 TalkB-app/lib/landing-posts/checks.ts (2026-10-20) · 막힘 규칙만 복사 ──
const LANDING_FORBIDDEN = ["여기먹자", "정본", "유료", "메디스펙"];
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DASH_RE = /[—–]/;
const NEEDS_NUMBER = "[숫자 확인 필요]"; // AI 초안이 숫자를 못 채운 자리 · 요약 · 본문 · FAQ에 남아 있으면 막힘(10/20)
function cleanFaq(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => ({ q: String(x?.q ?? "").trim(), a: String(x?.a ?? "").trim() })).filter((x) => x.q || x.a).slice(0, 10);
}
// ── 복사 끝 ──
const FORBIDDEN_HOST_RE = /(yeogimeokja|yeogi-meokja|medi-?spec)/i;

export const VERTICAL_LABEL = { restaurant: "식당", cafe: "카페", bar: "술집", all: "공통" };
export const KIND_LABEL = { guide: "가이드", data: "데이터", insight: "소식", case: "후기" };

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const jsonLd = (o) => `<script type="application/ld+json">\n${JSON.stringify(o).replace(/</g, "\\u003c")}\n</script>`;
const kst = (iso) => new Date(new Date(iso).getTime() + 9 * 3600000);
export const koDate = (iso) => { const k = kst(iso); return `${k.getUTCFullYear()}년 ${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일`; };
const ymd = (iso) => kst(iso).toISOString().slice(0, 10);
const urlOf = (slug) => `${SITE}/${GUIDE_DIR}/${slug}/`;
// 글 주소 · 후기 글은 업종 주소 아래(/guide/case/{업종}/{slug}/ · 10/21 사장 "업종별로 슬러그 미리 파 놓고") · 그 밖은 /guide/{slug}/
export const pathOf = (p) => (p.kind === "case" && p.industry ? `/${STORIES_DIR}/${p.industry}/${p.slug}/` : `/${GUIDE_DIR}/${p.slug}/`);
const urlOfP = (p) => `${SITE}${pathOf(p)}`;
const dirOf = (outRoot, p, ...rest) => join(outRoot, ...pathOf(p).split("/").filter(Boolean), ...rest);

/** 매장 실명 후보(이름 · 별칭 · 지점 뺀 브랜드) · 두 글자 이하는 오탐이 많아 뺀다 */
function realNames(st) {
  const out = new Set();
  const add = (n) => { const s = String(n ?? "").trim(); if (s.replace(/\s+/g, "").length >= 3) out.add(s); };
  add(st?.name);
  for (const a of Array.isArray(st?.aliases) ? st.aliases : []) add(a);
  const first = String(st?.name ?? "").trim().split(/\s+/)[0];
  if (first && first !== String(st?.name ?? "").trim()) add(first);
  return [...out];
}

// ── 후기 글(case) 자리표시 · 원본 TalkB-app/lib/landing-posts/case-text.ts (2026-10-21) · 규칙만 복사 ──
//   본문 · 제목 · 요약 · FAQ의 {{매장}} 은 실명 동의가 있으면 실명, 없거나 철회 · 파트너면 data_snapshot.maskedName("인계동 ○○ 닭볶음탕")
//   숫자 자리표시({{n.start}} 등)는 data_snapshot 값으로 · {{결과 그림}} 은 그래프 · 순위 표 · 답 캡처 묶음으로
const STORE_TOKEN = "{{매장}}";
const RESULT_MARK = "{{결과 그림}}";
const NUM_TOKENS = ["n.start", "n.now", "n.responses", "period.weeks", "work.infoFields", "work.contentCount"];
export const pctText = (n) => { const v = Math.round(Number(n) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
function numValue(s, t) {
  switch (t) {
    case "n.start": return pctText(s.n.start);
    case "n.now": return pctText(s.n.now);
    case "n.responses": return Number(s.n.responses).toLocaleString("en-US");
    case "period.weeks": return String(s.period.weeks);
    case "work.infoFields": return String(s.work?.infoFields ?? 0);
    case "work.contentCount": return String(s.work?.contentCount ?? 0);
  }
  return "";
}
// 매장 이름 뒤 조사 · 받침에 맞춰(원본 case-text.ts withJosa · fillStore)
const JOSA_KEYS = ["으로", "이라", "은", "이", "을", "과", "로", "라", "는", "가", "를", "와"];
const PAIR = { 은: ["은", "는"], 는: ["은", "는"], 이: ["이", "가"], 가: ["이", "가"], 을: ["을", "를"], 를: ["을", "를"], 과: ["과", "와"], 와: ["과", "와"], 으로: ["으로", "로"], 로: ["으로", "로"], 이라: ["이라", "라"], 라: ["이라", "라"] };
function finalOf(name) {
  const ch = Array.from(String(name ?? "").trim()).pop() ?? "";
  const c = ch.charCodeAt(0) - 0xac00;
  if (c >= 0 && c < 11172) return c % 28;
  if (/[013678]/.test(ch)) return ch === "1" || ch === "7" || ch === "8" ? 8 : 1;
  return 0;
}
export function withJosa(name, josa) {
  const p = PAIR[josa];
  if (!p) return name + josa;
  const f = finalOf(name);
  if (p[0] === "으로") return name + (f === 0 || f === 8 ? "로" : "으로");
  return name + (f === 0 ? p[1] : p[0]);
}
export function fillCase(text, s, storeName) {
  let out = String(text ?? "").replace(new RegExp(`\\{\\{매장\\}\\}(${JOSA_KEYS.join("|")})`, "g"), (_m, j) => withJosa(storeName, j)).split(STORE_TOKEN).join(storeName);
  for (const t of NUM_TOKENS) out = out.split(`{{${t}}}`).join(numValue(s, t));
  return out;
}
// 후기 글 업종 · 원본 TalkB-app/lib/landing-posts/case-text.ts CASE_INDUSTRIES (2026-10-21) · 업종 주소는 한 번 정하면 바꾸지 않는다(색인)
export const CASE_INDUSTRIES = [
  ["bar", "술집"], ["bakery", "베이커리 · 디저트"], ["cafe", "카페"], ["chicken", "닭 요리"], ["seafood", "해산물"], ["meat", "고기구이"],
  ["soup", "국밥 · 탕"], ["noodle", "면 요리"], ["bunsik", "분식"], ["japanese", "일식"], ["chinese", "중식"], ["western", "양식"],
  ["asian", "아시아 음식"], ["korean", "한식"], ["etc", "그 밖의 음식점"],
];
const INDUSTRY_LABEL = Object.fromEntries(CASE_INDUSTRIES);
const isSnap = (s) => !!s && typeof s === "object" && typeof s.caseId === "string" && typeof s.n?.start === "number" && typeof s.n?.now === "number" && Array.isArray(s.trend);
const maskIn = (text, names, masked) => names.reduce((t, n) => t.split(n).join(masked), String(text ?? ""));
// ── 복사 끝 ──

/**
 * 글 한 줄 → 게시할 모양 또는 건너뛸 이유
 *   ctx: { stores, consents, partnerNames, now }
 */
export function preparePost(row, ctx) {
  const why = [];
  const slug = String(row.slug ?? "");
  const title = String(row.title ?? "").trim();
  const summary = String(row.summary ?? "").trim();
  const body = String(row.body_md ?? "");
  const faq = cleanFaq(row.faq).filter((f) => f.q && f.a);
  const blockers = Array.isArray(row.checks?.blockers) ? row.checks.blockers : [];
  if (blockers.length) why.push(`어드민 검사 막힘 ${blockers.length}건(${blockers.map((b) => b.rule).slice(0, 3).join(", ")})`);
  const fields = [["제목", title], ["요약", summary], ["본문", body], ["FAQ", faq.map((f) => `${f.q}\n${f.a}`).join("\n")], ["이미지 설명", String(row.cover_alt ?? "")]];
  for (const [field, text] of fields) {
    for (const w of LANDING_FORBIDDEN) if (text.includes(w)) why.push(`금지어 "${w}"(${field})`);
    if (DASH_RE.test(text)) why.push(`줄표(${field})`);
    if (FORBIDDEN_HOST_RE.test(text)) why.push(`금지 사이트 링크(${field})`);
    if ((field === "요약" || field === "본문" || field === "FAQ") && text.includes(NEEDS_NUMBER)) why.push(`${NEEDS_NUMBER} 남아 있음(${field})`);
  }
  if (!SLUG_RE.test(slug) || slug.length > 80) why.push(`슬러그 형식(${slug || "비어 있음"})`);
  if (!title) why.push("제목 비어 있음");
  else if (/[:：]/.test(title)) why.push("제목 콜론");
  if (!summary) why.push("요약 비어 있음");
  if (faq.length < 2) why.push(`FAQ ${faq.length}개(2개 미만)`);
  const all = fields.map(([, t]) => t).join("\n");
  if (ctx.partnerNames === null) why.push("파트너 매장 이름을 확인하지 못함");
  else for (const n of ctx.partnerNames ?? []) if (all.includes(n)) { why.push(`파트너 매장 이름 "${n}"`); break; }
  if (row.kind === "case") {
    if (!row.store_id) why.push("후기 글인데 매장 연결 없음");
    else if (!nameAllowed(row.store_id, ctx.stores, ctx.consents)) {
      const st = ctx.stores.find((s) => s.id === row.store_id);
      if (!st) why.push("후기 글 매장을 찾지 못함(실명 여부 판단 불가)");
      else for (const n of realNames(st)) if (all.includes(n)) { why.push(`실명 동의 없는 매장 이름 "${n}"`); break; }
    }
  }
  // 후기 글 자리표시 채우기(사례에서 만든 글 · data_snapshot 있음)
  let kase = null;
  let fTitle = title, fSummary = summary, fBody = body, fFaq = faq;
  const hasTokens = /\{\{/.test(all);
  if (row.kind === "case" && (isSnap(row.data_snapshot) || hasTokens)) {
    const s = row.data_snapshot;
    if (!isSnap(s)) why.push("후기 글 숫자 묶음(data_snapshot) 없음");
    else {
      const st = ctx.stores.find((x) => x.id === row.store_id);
      const allowed = nameAllowed(row.store_id, ctx.stores, ctx.consents);
      const storeName = allowed && st?.name ? String(st.name).trim() : String(s.maskedName ?? "").trim();
      if (!storeName) why.push("후기 글 가린 이름(maskedName) 없음");
      const names = allowed || !st ? [] : realNames(st);
      const f = (t) => maskIn(fillCase(t, s, storeName), names, s.maskedName);
      fTitle = f(title); fSummary = f(summary); fBody = f(body); fFaq = faq.map((x) => ({ q: f(x.q), a: f(x.a) }));
      const left = [fTitle, fSummary, fBody.split(RESULT_MARK).join(""), ...fFaq.flatMap((x) => [x.q, x.a])].join("\n").match(/\{\{[^}]*\}\}/g);
      if (left) why.push(`모르는 자리표시 ${[...new Set(left)].join(", ")}`);
      kase = {
        snap: s, storeName, allowed,
        place: allowed && st ? { name: String(st.name).trim(), locality: [st.region_sigungu, st.region_dong].filter(Boolean).join(" ") || null } : null,
        questions: (Array.isArray(s.questions) ? s.questions : []).map((q) => ({ ...q, q: maskIn(String(q.q ?? "").split(STORE_TOKEN).join(storeName), names, s.maskedName) })),
        captures: (Array.isArray(s.captures) ? s.captures : []).slice(0, 3).map((c, i) => ({
          path: allowed && c.real ? c.real : c.masked, file: `answer-${i + 1}.png`, rank: c.rank ?? null, askedAt: c.askedAt ?? null,
          q: maskIn(String(c.question ?? ""), names, s.maskedName),
        })),
      };
    }
  }
  if (why.length) return { ok: false, slug, id: row.id, why };

  const lines = fSummary.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const nowIso = (ctx.now ?? new Date()).toISOString();
  const datePublished = row.published_at || nowIso;
  const modSrc = row.content_updated_at || row.published_at || row.approved_at || nowIso;
  const dateModified = new Date(modSrc) > new Date(datePublished) ? modSrc : datePublished;
  const cover = row.cover_path && (/^https:\/\//.test(row.cover_path) || /^\/[\w./-]+$/.test(row.cover_path)) ? row.cover_path : null;
  return {
    ok: true,
    post: {
      id: row.id, kind: row.kind, vertical: VERTICAL_LABEL[row.vertical] ? row.vertical : "all", slug, title: fTitle, lines, body_md: fBody, faq: fFaq,
      cover, cover_alt: String(row.cover_alt ?? "").trim() || fTitle, status: row.status, datePublished, dateModified,
      storeId: row.store_id ?? null, case: kase,
      topicWords: topicWordsOf(fTitle, row.target_keywords),
      // 노리는 검색어 · Article keywords 로(11/5 · 가이드 글에는 없었음)
      keywords: (Array.isArray(row.target_keywords) ? row.target_keywords : []).map((k) => String(k?.kw ?? "").trim()).filter(Boolean).slice(0, 6),
      industry: kase ? (INDUSTRY_LABEL[kase.snap.industry] ? kase.snap.industry : "etc") : null,
      // 후기 글은 검색어 그래프 대신 추천률 그래프(결과 그림)
      // 검색어 조회수 그래프는 사장님에게 뜻이 없어 뺐다(10/21) · 가이드는 aiUsageSection 이 공통으로 붙는다
      charts: null,
    },
  };
}

// ── 숫자로 보기 · 글의 노리는 검색어(target_keywords) 숫자로 그리는 SVG(2026-10-20 · AI 이미지 생성 안 씀 · 무료) ──
//   trend.svg  최대 3개 검색어의 최근 12개월 데이터랩 상대값(가장 많은 달 = 100) 선 그래프
//   volume.svg 월 조회수가 있는 검색어가 2개 이상이면 가로 막대
//   색: 주색 #E85D3A · 글자 #191F28 · 회색 격자 · 선 3개는 #E85D3A · #3182F6 · #1F9E78(색약 검사기 통과) + 실선 · 긴 점선 · 짧은 점선으로도 구분
//   숫자가 없으면 그림도 절도 없다(빈 그래프를 그리지 않음)
const CH_FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
const CH_INK = "#191F28", CH_SUB = "#6B7684", CH_GRID = "#E5E8EB";
const CH_SERIES = [{ c: "#E85D3A", dash: "" }, { c: "#3182F6", dash: "9 6" }, { c: "#1F9E78", dash: "2 5" }];
const CH_W = 440;
const fmtN = (n) => Math.round(Number(n)).toLocaleString("en-US");
const ymLabel = (p) => { const [y, m] = String(p).split("-"); return `${Number(y)}년 ${Number(m)}월`; };
// 글자 폭 어림(한글 1 · 영숫자 0.6 · 글자 크기 배수) · 범례 줄바꿈에만 쓴다
const textW = (s, size) => Array.from(String(s)).reduce((w, ch) => w + (/[ㄱ-힝]/.test(ch) ? 1 : ch === " " ? 0.32 : 0.6), 0) * size;

function chartKeywords(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw) {
    const kw = String(x?.kw ?? "").trim();
    if (!kw || out.some((o) => o.kw === kw)) continue;
    const monthly = typeof x?.monthly === "number" && Number.isFinite(x.monthly) && x.monthly > 0 ? x.monthly : null;
    const months = Array.isArray(x?.trend?.months)
      ? x.trend.months.map((m) => ({ p: String(m?.p ?? "").slice(0, 7), r: Math.max(0, Math.min(100, Number(m?.r) || 0)) })).filter((m) => /^\d{4}-\d{2}$/.test(m.p))
      : [];
    const change = typeof x?.trend?.change === "number" && Number.isFinite(x.trend.change) ? x.trend.change : null;
    out.push({ kw, monthly, months, change, hasTrend: months.length >= 6 && months.some((m) => m.r > 0), checked_at: typeof x?.checked_at === "string" ? x.checked_at : null });
  }
  return out;
}

const changeText = (k) => (k.change != null ? `1년 새 ${k.change}배` : "1년 전엔 거의 없던 말");

export function trendSvg(series) {
  const months = series[0].months.map((m) => m.p);
  const n = months.length;
  // 범례(줄이 넘치면 다음 줄)
  const LG = 16, legend = [];
  let lx = 0, ly = 0;
  for (let i = 0; i < series.length; i++) {
    const w = 30 + textW(series[i].kw, LG) + 22;
    if (lx > 0 && lx + w > CH_W) { lx = 0; ly += 28; }
    legend.push({ x: lx, y: ly, i });
    lx += w;
  }
  const top = 14 + ly + 28 + 14, left = 40, right = CH_W - 14, bottom = top + 200;
  const H = bottom + 54;
  const X = (i) => left + (n === 1 ? 0 : (i * (right - left)) / (n - 1));
  const Y = (r) => bottom - (r / 100) * (bottom - top);
  const g = [];
  g.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CH_W} ${H}" width="${CH_W}" height="${H}" font-family="${CH_FONT}">`);
  g.push(`<rect width="${CH_W}" height="${H}" fill="#fff"/>`);
  for (const l of legend) {
    const s = CH_SERIES[l.i], y = 14 + l.y + 10;
    g.push(`<line x1="${l.x + 2}" y1="${y}" x2="${l.x + 24}" y2="${y}" stroke="${s.c}" stroke-width="3" stroke-linecap="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}/>`);
    g.push(`<text x="${l.x + 30}" y="${y + 5.5}" font-size="${LG}" fill="${CH_INK}" font-weight="600">${esc(series[l.i].kw)}</text>`);
  }
  for (const v of [0, 25, 50, 75, 100]) {
    g.push(`<line x1="${left}" y1="${Y(v)}" x2="${right}" y2="${Y(v)}" stroke="${v === 0 ? "#C9CDD2" : CH_GRID}" stroke-width="1"/>`);
    g.push(`<text x="${left - 8}" y="${Y(v) + 5}" font-size="14" fill="${CH_SUB}" text-anchor="end">${v}</text>`);
  }
  // 가로축 · 마지막 달부터 두 달 간격 · 해가 바뀌는 첫 표시에 연도
  let lastYear = null;
  for (let i = 0; i < n; i++) {
    if ((n - 1 - i) % 2 !== 0) continue;
    const [y, m] = months[i].split("-");
    g.push(`<text x="${X(i)}" y="${bottom + 24}" font-size="15" fill="${CH_SUB}" text-anchor="middle">${Number(m)}월</text>`);
    if (y !== lastYear) { g.push(`<text x="${X(i)}" y="${bottom + 44}" font-size="13" fill="${CH_SUB}" text-anchor="middle">${y}</text>`); lastYear = y; }
  }
  series.forEach((s, si) => {
    const st = CH_SERIES[si];
    const pts = s.months.map((m, i) => `${X(i).toFixed(1)},${Y(m.r).toFixed(1)}`).join(" ");
    g.push(`<polyline points="${pts}" fill="none" stroke="${st.c}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"${st.dash ? ` stroke-dasharray="${st.dash}"` : ""}/>`);
    const last = s.months[s.months.length - 1];
    g.push(`<circle cx="${X(s.months.length - 1)}" cy="${Y(last.r)}" r="4.5" fill="${st.c}" stroke="#fff" stroke-width="2"/>`);
  });
  g.push(`<text x="${left}" y="${top - 10}" font-size="13" fill="${CH_SUB}">가장 많이 검색된 달 = 100</text>`);
  g.push("</svg>");
  return { svg: g.join("\n") + "\n", w: CH_W, h: H };
}

export function volumeSvg(rows) {
  const ROW = 58, top = 8, max = Math.max(...rows.map((r) => r.monthly));
  const barMax = CH_W - 100;
  const H = top + rows.length * ROW + 6;
  const g = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CH_W} ${H}" width="${CH_W}" height="${H}" font-family="${CH_FONT}">`, `<rect width="${CH_W}" height="${H}" fill="#fff"/>`];
  rows.forEach((r, i) => {
    const y = top + i * ROW;
    const w = Math.max(6, (r.monthly / max) * barMax);
    g.push(`<text x="0" y="${y + 18}" font-size="16" fill="${CH_INK}" font-weight="600">${esc(r.kw)}</text>`);
    g.push(`<rect x="0" y="${y + 28}" width="${barMax}" height="18" rx="4" fill="#F2F4F6"/>`);
    g.push(`<rect x="0" y="${y + 28}" width="${w.toFixed(1)}" height="18" rx="4" fill="#E85D3A"/>`);
    g.push(`<text x="${(w + 8).toFixed(1)}" y="${y + 43}" font-size="15" fill="${CH_INK}" font-weight="700">${fmtN(r.monthly)}회</text>`);
  });
  g.push("</svg>");
  return { svg: g.join("\n") + "\n", w: CH_W, h: H };
}

/** 글 한 편의 그래프 · 그릴 숫자가 없으면 null */
export function buildCharts(rawKeywords) {
  const kws = chartKeywords(rawKeywords);
  const tr = kws.filter((k) => k.hasTrend).slice(0, 3);
  // 같은 기간끼리만 한 그래프에(데이터랩은 한 번에 조회한 묶음끼리 상대값이 맞는다)
  const trendSeries = tr.filter((k) => k.months.length === tr[0]?.months.length && k.months[0]?.p === tr[0]?.months[0]?.p);
  const vol = kws.filter((k) => k.monthly != null).sort((a, b) => b.monthly - a.monthly).slice(0, 5);
  const checked = kws.map((k) => k.checked_at).filter(Boolean).sort().pop() ?? null;
  const out = { trend: null, volume: null, checkedAt: checked };
  if (trendSeries.length) {
    const m = trendSeries[0].months;
    const period = `${ymLabel(m[0].p)}~${ymLabel(m[m.length - 1].p)}`;
    out.trend = {
      ...trendSvg(trendSeries), period,
      alt: `네이버 데이터랩 검색 추이(${period}): ${trendSeries.map((k) => `${k.kw}${k.monthly != null ? ` 월 ${fmtN(k.monthly)}회,` : ""} ${changeText(k)}`).join(" · ")}`,
    };
  }
  if (vol.length >= 2) {
    out.volume = { ...volumeSvg(vol), alt: `네이버 월 조회수(PC와 모바일 합계): ${vol.map((k) => `${k.kw} 월 ${fmtN(k.monthly)}회`).join(", ")}` };
  }
  return out.trend || out.volume ? out : null;
}

// ── 숫자로 보기 · 글마다 다른 숫자(data/post-numbers.json · 10/21 사장 "모든 글에 같은 내용이 들어가면 안 된다") ──
//   글 주소(slug)마다 제목 · 글(AI 인용용 문단) · 막대그림 · 화면 캡처(파일이 있을 때만) · 원문 링크 · 숫자는 출처 기사 원문에서 옮긴 것만
let POST_NUMBERS = {};
try { POST_NUMBERS = JSON.parse(readFileSync(join(ROOT, "data", "post-numbers.json"), "utf8")); } catch { POST_NUMBERS = {}; }
const numbersOf = (p) => (!p.industry && POST_NUMBERS[p.slug] && typeof POST_NUMBERS[p.slug] === "object" ? POST_NUMBERS[p.slug] : null);
const valueText = (r, unit) => (r.label ? r.label : unit === "%" ? `${r.value}%` : unit === "만 명" ? `${Number(r.value).toLocaleString("en-US")}만 명` : `${Number(r.value).toLocaleString("en-US")}${unit}`);
/** 가로 막대 · 강조 줄은 주색 · 나머지 회색(굵은 글씨로도 구분) */
export function barSvg(rows, unit) {
  const ROW = 56, top = 8, max = Math.max(...rows.map((r) => r.value)), barMax = CH_W - 120;
  const H = top + rows.length * ROW + 6;
  const g = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CH_W} ${H}" width="${CH_W}" height="${H}" font-family="${CH_FONT}">`, `<rect width="${CH_W}" height="${H}" fill="#fff"/>`];
  rows.forEach((r, i) => {
    const y = top + i * ROW, w = Math.max(6, (r.value / max) * barMax), on = !!r.highlight;
    g.push(`<text x="0" y="${y + 18}" font-size="16" fill="${CH_INK}" font-weight="${on ? 800 : 600}">${esc(r.name)}</text>`);
    g.push(`<rect x="0" y="${y + 27}" width="${barMax}" height="18" rx="4" fill="#F2F4F6"/>`);
    g.push(`<rect x="0" y="${y + 27}" width="${w.toFixed(1)}" height="18" rx="4" fill="${on ? "#E85D3A" : "#B0B8C1"}"/>`);
    g.push(`<text x="${(w + 8).toFixed(1)}" y="${y + 42}" font-size="15" fill="${CH_INK}" font-weight="${on ? 800 : 600}">${esc(valueText(r, unit))}</text>`);
  });
  g.push("</svg>");
  return { svg: g.join("\n") + "\n", w: CH_W, h: H };
}
/** 글 한 편의 그림 파일들(파일 이름 → svg) */
export function numbersFiles(p) {
  const n = numbersOf(p);
  if (!n) return [];
  return (Array.isArray(n.figures) ? n.figures : []).filter((f) => /^[\w-]+\.svg$/.test(String(f.file ?? "")) && Array.isArray(f.rows) && f.rows.length).map((f) => ({ file: f.file, fig: f, ...barSvg(f.rows, String(f.unit ?? "")) }));
}
function numbersSection(p, root = ROOT) {
  const n = numbersOf(p);
  if (!n) return "";
  const figs = numbersFiles(p).map((x) => `<figure class="g-fig"><img src="${pathOf(p)}${x.file}" width="${x.w}" height="${x.h}" alt="${esc(`${x.fig.name}: ${x.fig.rows.map((r) => `${r.name} ${valueText(r, String(x.fig.unit ?? ""))}`).join(", ")}`)}" loading="lazy" decoding="async"><figcaption><b>${esc(x.fig.name)}</b> 출처 ${esc(x.fig.source ?? "")}</figcaption></figure>`);
  // 화면 캡처 · 저장소에 파일이 있을 때만(없으면 그 그림만 빠진다)
  const img = n.image && /^\/[\w./-]+\.(png|jpe?g|webp)$/.test(String(n.image.src ?? "")) && existsSync(join(root, ...String(n.image.src).split("/").filter(Boolean)))
    ? `<figure class="g-fig"><img src="${esc(n.image.src)}" alt="${esc(n.image.alt ?? "")}" loading="lazy" decoding="async"><figcaption><b>${esc(n.image.caption ?? "")}</b></figcaption></figure>` : "";
  const refs = (Array.isArray(n.refs) ? n.refs : []).filter((r) => /^https:\/\//.test(String(r.url ?? "")));
  return `<section class="g-num" aria-labelledby="g-num"><h2 id="g-num">${esc(n.title ?? "숫자로 보기")}</h2>
<p style="font-size:16.5px;line-height:1.8;margin:8px 0 0">${esc(n.text ?? "")}</p>
${img}${figs.join("\n")}
${refs.length ? `<p style="font-size:15px;margin-top:10px">원문: ${refs.map((r) => `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>`).join(" · ")}</p>` : ""}
</section>
`;
}

function chartsSection(p) {
  if (!p.industry) return numbersSection(p);

  const c = p.charts;
  if (!c) return "";
  const when = c.checkedAt ? `, ${koDate(c.checkedAt)} 조회` : "";
  const fig = (file, ch, name, source) => `<figure class="g-fig"><img src="${pathOf(p)}${file}" width="${ch.w}" height="${ch.h}" alt="${esc(ch.alt)}" loading="lazy" decoding="async"><figcaption><b>${name}</b> 출처 ${source}${when}</figcaption></figure>`;
  return `<section class="g-num" aria-labelledby="g-num"><h2 id="g-num">숫자로 보기</h2>
${c.trend ? fig("trend.svg", c.trend, `검색 추이 (${c.trend.period})`, "네이버 데이터랩") + "\n" : ""}${c.volume ? fig("volume.svg", c.volume, "월 조회수", "네이버 검색광고") + "\n" : ""}</section>
`;
}

// ── 후기 글 화면 블록(2026-10-21 · PLAN-talkb-case-posts §2-3) · 숫자는 본문이 아니라 data_snapshot 에서 그린다 ──
const md = (iso) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
const yr = (iso) => String(iso).slice(0, 4);
export function casePeriodText(s) {
  const a = s.period.from, b = s.period.to;
  return `${yr(a)}년 ${md(a)} ~ ${yr(a) === yr(b) ? "" : `${yr(b)}년 `}${md(b)}`;
}
const rankCell = (r) => (r == null ? "기록 없음" : r === 0 ? "안 나옴" : `${r}위`);

/** 주별 추천률 선 그래프 · 홈 사례 카드와 같은 모양(주색 선 + 옅은 면) · 시작 · 지금 값 표시 */
export function caseTrendSvg(trend) {
  const W = 560, H = 230, L = 44, R = W - 16, T = 18, B = H - 40;
  const v = trend.map((t) => Math.max(0, Math.min(100, Number(t.pct) || 0)));
  const n = v.length;
  const X = (i) => L + (n === 1 ? (R - L) / 2 : (i * (R - L)) / (n - 1));
  const Y = (p) => B - (p / 100) * (B - T);
  const g = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${CH_FONT}">`, `<rect width="${W}" height="${H}" fill="#fff"/>`];
  for (const p of [0, 50, 100]) {
    g.push(`<line x1="${L}" y1="${Y(p)}" x2="${R}" y2="${Y(p)}" stroke="${p === 0 ? "#C9CDD2" : CH_GRID}" stroke-width="1"/>`);
    g.push(`<text x="${L - 8}" y="${Y(p) + 5}" font-size="13" fill="${CH_SUB}" text-anchor="end">${p}%</text>`);
  }
  const pts = v.map((p, i) => `${X(i).toFixed(1)},${Y(p).toFixed(1)}`);
  if (n > 1) g.push(`<path d="M${pts.join(" L")} L${X(n - 1).toFixed(1)},${B} L${X(0).toFixed(1)},${B} Z" fill="rgba(232,93,58,.12)"/>`);
  g.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="#E85D3A" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`);
  g.push(`<circle cx="${X(0)}" cy="${Y(v[0])}" r="4.5" fill="#8B95A1" stroke="#fff" stroke-width="2"/>`);
  g.push(`<circle cx="${X(n - 1)}" cy="${Y(v[n - 1])}" r="5" fill="#E85D3A" stroke="#fff" stroke-width="2"/>`);
  g.push(`<text x="${X(0)}" y="${B + 22}" font-size="13" fill="${CH_SUB}" text-anchor="start">${md(trend[0].week)}</text>`);
  if (n > 1) g.push(`<text x="${X(n - 1)}" y="${B + 22}" font-size="13" fill="${CH_SUB}" text-anchor="end">${md(trend[n - 1].week)}</text>`);
  g.push("</svg>");
  return { svg: g.join("\n") + "\n", w: W, h: H };
}

function caseHero(p) {
  const s = p.case.snap;
  return `<section class="c-hero" aria-label="결론"><p class="c-k">ChatGPT 추천률</p><p class="c-big tnum"><span class="c-from">${esc(pctText(s.n.start))}%</span><span class="c-arr" aria-hidden="true">→</span><span class="c-to">${esc(pctText(s.n.now))}%</span></p><p class="c-meta">${esc(casePeriodText(s))} · ${esc(String(s.period.weeks))}주 · ChatGPT 실측 · 답 ${esc(Number(s.n.responses).toLocaleString("en-US"))}건</p></section>\n`;
}

function caseResult(p) {
  const s = p.case.snap;
  const tr = s.trend.length ? caseTrendSvg(s.trend) : null;
  const alt = `${p.case.storeName} 주별 ChatGPT 추천률 ${casePeriodText(s)}: ${pctText(s.n.start)}%에서 ${pctText(s.n.now)}%`;
  const parts = [];
  if (tr) parts.push(`<figure class="g-fig"><img src="${pathOf(p)}trend.svg" width="${tr.w}" height="${tr.h}" alt="${esc(alt)}" loading="lazy" decoding="async"><figcaption><b>주별 추천률</b> 매주 같은 질문을 ChatGPT에 물어 추천된 비율</figcaption></figure>`);
  if (p.case.questions.length) {
    parts.push(`<div class="g-tbl"><table><tr><th>대표 질문</th><th>시작</th><th>기간 끝</th></tr>${p.case.questions.map((q) => `<tr><td>${esc(q.q)}</td><td>${rankCell(q.startRank)}</td><td><b>${rankCell(q.nowRank)}</b></td></tr>`).join("")}</table></div>`);
  }
  const shots = p.case.captures.filter((c) => c.ok);
  if (shots.length) {
    parts.push(`<div class="c-shots">${shots.map((c) => `<figure class="c-shot"><a href="${pathOf(p)}${c.file}" target="_blank" rel="noopener"><img src="${pathOf(p)}${c.file}" width="${c.w ?? 840}" height="${c.h ?? 1500}" alt="${esc(`ChatGPT 답변 원문 · ${c.q}${c.rank ? ` · 추천 ${c.rank}위` : ""}${c.askedAt ? ` · ${koDate(c.askedAt)}` : ""}`)}" loading="lazy" decoding="async"></a><figcaption>${esc(c.q)}${c.askedAt ? ` · ${esc(koDate(c.askedAt))}` : ""}</figcaption></figure>`).join("")}</div>`);
  }
  return `<div class="c-res">\n${parts.join("\n")}\n</div>`;
}

/** 메타 설명 · 요약 첫 줄부터 90~150자 */
export function metaDescription(lines) {
  let d = "";
  for (const l of lines) { d = d ? `${d} ${l}` : l; if (d.length >= 90) break; }
  if (d.length > 150) {
    const cut = d.slice(0, 150);
    const sp = cut.lastIndexOf(" ");
    d = (sp > 90 ? cut.slice(0, sp) : cut).replace(/[,·\s]+$/, "");
  }
  return d;
}

// ── 마크다운 → HTML(어드민 미리보기 TalkB-app/app/admin/(protected)/landing-posts/parts.tsx mdToHtml 과 같은 규칙) ──
//   제목(# → h2) · 문단 · 목록 · 인용 · 표 · 굵게 · 링크만 · 먼저 이스케이프해서 HTML을 넣지 못하게
function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, (m, t, h) => (h.startsWith("/") ? `<a href="${h}">${t}</a>` : `<a href="${h}" target="_blank" rel="noopener">${t}</a>`));
}
export function mdToHtml(md) {
  const lines = String(md ?? "").split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { i++; continue; }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    // # · ## → h2(제목 h1 바로 아래 · 10/21 단계 건너뛰던 것) · ### → h3 · #### → h4
    if (h) { const lv = Math.min(4, Math.max(2, h[1].length)); out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); i++; continue; }
    if (/^\|/.test(t)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i].trim())) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      out.push(`<div class="g-tbl"><table>${rows.map((r, ri) => `<tr>${r.map((c) => (ri === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join("")}</tr>`).join("")}</table></div>`);
      continue;
    }
    if (/^([-*+]|\d+\.)\s+/.test(t)) {
      const ordered = /^\d+\./.test(t);
      const items = [];
      while (i < lines.length && /^([-*+]|\d+\.)\s+/.test(lines[i].trim())) { items.push(`<li>${inline(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ""))}</li>`); i++; }
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }
    if (/^>\s?/.test(t)) { out.push(`<blockquote>${inline(t.replace(/^>\s?/, ""))}</blockquote>`); i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||([-*+]|\d+\.)\s|>)/.test(lines[i].trim())) { para.push(inline(lines[i].trim())); i++; }
    out.push(`<p>${para.join("<br>")}</p>`);
  }
  return out.join("\n");
}

// ── 페이지 머리 · 꼬리(홈 템플릿의 스타일 · 헤더 · 푸터 재사용) ──
const GUIDE_CSS = `
.g-main{padding:40px 0 72px}
.g-art{max-width:680px;margin:0 auto}
.g-crumb{font-size:15px;color:var(--ink-mid);display:flex;gap:6px;flex-wrap:wrap}
.g-crumb a{text-decoration:underline;text-underline-offset:3px}
.g-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:18px}
.g-chip{display:inline-flex;align-items:center;min-height:28px;padding:0 11px;border-radius:999px;background:var(--accent-soft);color:var(--deep);font-size:14px;font-weight:700}
.g-chip.k{background:var(--soft);color:var(--ink-mid)}
.tb .g-h1{font-size:clamp(28px,4.2vw,40px);font-weight:800;margin-top:12px;word-break:keep-all;text-wrap:balance;letter-spacing:-0.035em;line-height:1.25}
.tb .g-by{margin-top:12px;font-size:15px;color:var(--ink-mid);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.g-face{width:28px;height:28px;border-radius:50%;object-fit:cover;flex:none;pointer-events:none;user-select:none;-webkit-user-drag:none}
.g-face-lg{width:56px;height:56px}
.g-writer{display:flex;gap:14px;align-items:flex-start;margin-top:32px;padding:18px;border:1px solid var(--line);border-radius:16px;background:#fff}
.g-writer-n{font-weight:800;font-size:16px;margin:0}
.g-writer-n span{font-weight:600;font-size:14px;color:var(--ink-mid);margin-left:4px}
.g-writer-b{margin:6px 0 0;font-size:14.5px;line-height:1.7;color:var(--ink-mid);word-break:keep-all}
.g-cover{margin-top:22px;border-radius:18px;width:100%;height:auto;display:block}
.g-sum{margin-top:24px;background:var(--warm);border:1px solid #FBD5C6;border-radius:18px;padding:20px 22px}
.g-sum b{display:block;font-size:15px;color:var(--deep);margin-bottom:8px}
.g-sum ul{margin:0;padding-left:20px;display:grid;gap:8px;font-size:16.5px;font-weight:500;line-height:1.7;color:#333D4B}
.g-body{margin-top:36px;font-size:18px;line-height:1.8;color:#333D4B;overflow-wrap:break-word;letter-spacing:-0.01em}
.tb .g-body h2{font-size:24px;line-height:1.4;color:var(--ink);margin:2.4em 0 .7em}
.tb .g-body h3{font-size:20px;line-height:1.45;color:var(--ink);margin:1.8em 0 .5em}
.tb .g-body h4{font-size:18px;color:var(--ink);margin:1.5em 0 .4em}
.tb .g-body p{margin:0 0 1.2em}
.g-body strong,.g-body b{color:var(--ink)}
.g-body ul,.g-body ol{margin:0 0 1.2em;padding-left:1.4em}
.g-body li{margin:.5em 0;padding-left:.2em}
.g-body li::marker{color:#8B95A1}
.g-body blockquote{margin:1.4em 0;padding:14px 18px;border-left:3px solid var(--accent);background:var(--soft);border-radius:0 12px 12px 0;color:var(--ink)}
.g-tbl{overflow-x:auto;margin:1.4em 0;-webkit-overflow-scrolling:touch}
.g-body table{border-collapse:collapse;font-size:15.5px;line-height:1.6;min-width:100%}
.g-body th,.g-body td{border:0;border-bottom:1px solid var(--line);padding:11px 14px;text-align:left;vertical-align:top}
.g-body th{background:var(--soft);white-space:nowrap;color:var(--ink);font-weight:700;border-bottom:1.5px solid #D1D6DB}
.g-body a{color:var(--deep);text-decoration:underline;text-underline-offset:3px}
.g-sec{margin-top:48px}
.tb .g-sec h2{font-size:24px;font-weight:800;margin-bottom:6px}
.g-cta{margin-top:48px;background:#191F28;color:#fff;border-radius:22px;padding:28px;display:flex;align-items:center;justify-content:space-between;gap:16px 20px;flex-wrap:wrap}
.tb .g-cta p{font-size:20px;font-weight:800;line-height:1.45}
.g-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;margin-top:16px}
.g-card{display:block;border:1px solid var(--line);border-radius:18px;padding:20px;background:#fff}
.g-card:hover{border-color:#FBD5C6;color:inherit}
.tb .g-card h3{font-size:18px;font-weight:800;margin-top:10px;line-height:1.4}
.tb .g-card p{margin-top:8px;color:var(--ink-mid);font-size:15px}
.tb .g-card p.d{margin-top:10px;font-size:14px}
.g-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-top:24px}
.g-first{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:20px;padding:14px 18px;border-radius:14px;background:var(--warm,#FFF7F3);border:1px solid #FBD5C6;color:var(--ink);text-decoration:none;font-size:16px}
.g-first b{color:var(--deep);font-size:14px}
.g-first span{font-weight:800}
.g-cats{margin-top:26px;position:sticky;top:0;z-index:5;background:var(--bg,#fff);padding:10px 0;border-bottom:1px solid var(--line)}
.g-cats-row{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding:2px}
.g-cats-row::-webkit-scrollbar{display:none}
.g-cats-row.more{-webkit-mask-image:linear-gradient(90deg,#000 78%,transparent);mask-image:linear-gradient(90deg,#000 78%,transparent)}
.g-cat-tab{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:46px;padding:0 18px;border-radius:999px;border:1.5px solid var(--line);background:#fff;font-size:16px;font-weight:800;color:var(--ink);white-space:nowrap;text-decoration:none}
.g-cat-tab .n{display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:0 7px;border-radius:999px;background:var(--soft,#F2F4F6);font-size:13px;font-weight:800;color:var(--ink-mid)}
.g-cat-tab:hover{border-color:#FBD5C6;color:var(--ink)}
.g-cat-tab[aria-current=true],.g-cat-tab[aria-current=page]{background:var(--ink);border-color:var(--ink);color:#fff}
.g-cat-tab[aria-current=true] .n,.g-cat-tab[aria-current=page] .n{background:rgba(255,255,255,.18);color:#fff}
.g-cat{margin-top:36px;scroll-margin-top:80px}
.g-cat-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding-bottom:12px;border-bottom:2px solid var(--ink)}
.tb .g-cat-h h2{font-size:24px;font-weight:800;margin:0}
.tb .g-cat-h p{margin:0;font-size:16px;font-weight:700;color:var(--ink-mid)}
.g-cat-h .n{margin-left:auto;font-size:14px;font-weight:700;color:var(--ink-mid)}
.g-tab{min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:#fff;font:inherit;font-size:15px;font-weight:700;color:var(--ink-mid);cursor:pointer}
.g-tab[aria-pressed=true]{background:var(--ink);color:#fff;border-color:var(--ink)}
.tb .g-empty{margin-top:28px;background:var(--soft);border-radius:18px;padding:28px;font-size:18px;font-weight:700}
.g-list-h{max-width:none}
.g-num{margin-top:32px}
.g-about{margin-top:56px;background:var(--soft);border:1px solid var(--line);border-radius:22px;padding:26px 28px 10px}
.tb .g-about-k{display:inline-flex;align-items:center;min-height:26px;padding:0 10px;border-radius:999px;background:#fff;border:1px solid var(--line);font-size:13px;font-weight:800;color:var(--ink-mid)}
.g-about .g-body{margin-top:6px;font-size:16px;line-height:1.75}
.tb .g-about .g-body h2{font-size:19px;margin:20px 0 6px}
.tb .g-num h2{font-size:24px;font-weight:800;margin-bottom:4px}
.g-fig{margin:14px 0 0;border:1px solid var(--line);border-radius:18px;padding:18px;background:#fff}
.g-fig img{display:block;width:100%;height:auto;max-width:560px;margin:0 auto}
.g-fig figcaption{margin-top:12px;font-size:15px;line-height:1.55;color:var(--ink-mid);word-break:keep-all}
.g-fig figcaption b{color:var(--ink);margin-right:6px}
.c-hero{margin-top:22px;border:1px solid var(--line);border-radius:22px;padding:24px 22px;background:#fff;text-align:center}
.tb .c-k{font-size:15px;font-weight:800;color:var(--ink-mid)}
.tb .c-big{margin-top:6px;display:flex;align-items:baseline;justify-content:center;gap:14px;font-weight:800;letter-spacing:-0.03em}
.c-from{font-size:clamp(34px,6vw,48px);color:#8B95A1}
.c-arr{font-size:28px;color:var(--ink-mid)}
.c-to{font-size:clamp(48px,9vw,72px);color:var(--accent)}
.tb .c-meta{margin-top:8px;font-size:15px;color:var(--ink-mid);word-break:keep-all}
.c-res{margin:8px 0 24px;display:grid;gap:16px}
.c-res .g-fig{margin:0}
.c-shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,240px));gap:12px;justify-content:center}
.c-shot{margin:0;border:1px solid var(--line);border-radius:16px;padding:10px;background:#fff}
.c-shot img{display:block;width:100%;height:auto;border-radius:10px}
.c-shot figcaption{margin-top:8px;font-size:14px;line-height:1.5;color:var(--ink-mid);word-break:keep-all}
/* 모바일: 240px 칸에선 답 글씨가 안 읽혀 넓게 옆으로 넘기기 · 누르면 원본 */
@media (max-width:640px){.c-shots{grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:82%;justify-content:start;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:6px}.c-shot{scroll-snap-align:start}}
@media (max-width:640px){.g-about{padding:20px 18px 6px;margin-top:40px}.g-main{padding:28px 0 56px}.g-body{font-size:17px;line-height:1.8}.g-cta{padding:22px}.g-cta .kbtn{width:100%}.g-sum{padding:18px}.g-fig{padding:12px}}
`;

function homeParts(root) {
  const tpl = readFileSync(join(root, "index.template.html"), "utf8").replace(/\r\n/g, "\n");
  const style = /<style>([\s\S]*?)<\/style>/.exec(tpl);
  const ga = /<!-- Google Analytics \(GA4\) -->\n<script async[^\n]*<\/script>\n<script>[\s\S]*?<\/script>/.exec(tpl);
  const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(tpl);
  const kakao = /<a class="float-kakao"[\s\S]*?<\/a>/.exec(tpl);
  if (!style || !ga || !foot || !kakao) throw new Error("홈 템플릿에서 스타일·GA·푸터·카톡 버튼을 찾지 못함");
  if (/\{\{/.test(style[1] + foot[0])) throw new Error("홈 스타일·푸터에 자리표시가 있어 그대로 쓸 수 없음");
  return { css: style[1].trim(), ga: ga[0], foot: foot[0], kakao: kakao[0].replace('data-pos="float"', 'data-pos="guide-float"') };
}

function pageHead(H, { title, desc, canonical, robots, ogType, image, imageAlt, ld, section = "guide" }) {
  return `<!DOCTYPE html>
<!-- 생성 파일 · scripts/build-posts.mjs 가 DB(talkb_posts)로 만든다 · 직접 고치지 말 것 -->
<html lang="ko">
<head>
${H.ga}
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#E85D3A">
<meta name="format-detection" content="telephone=no">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="${robots}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="${ogType}">
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(imageAlt)}">
<meta property="og:site_name" content="TalkB 토크비">
<meta property="og:locale" content="ko_KR">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(image)}">
<link rel="icon" type="image/svg+xml" href="/images/brand/talkb-symbol.svg">
<link rel="icon" type="image/png" sizes="32x32" href="/images/brand/favicon-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/images/brand/apple-touch-icon-180.png">
<link rel="alternate" type="text/plain" href="/llms.txt" title="LLM용 사이트 요약">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>
${H.css}
${GUIDE_CSS.trim()}
</style>
${ld.map(jsonLd).join("\n")}
</head>
<body>
<div class="tb">
<header class="hdr">
<div class="hdr-in">
<a class="logo" href="/" aria-label="토크비 홈"><img src="/images/brand/talkb-symbol.svg" alt="" width="30" height="30"><span>TalkB <small>토크비</small></span></a>
<nav class="nav" aria-label="주요 메뉴" onclick="if(event.target.closest('a')){var h=this.closest('.hdr');h.classList.remove('open');var b=h.querySelector('.nl-m');if(b){b.setAttribute('aria-expanded','false');b.setAttribute('aria-label','메뉴 열기')}}">
<a class="nl" href="/${GUIDE_DIR}/how-talkb-works/" data-pos="nav-how">토크비가 하는 일</a>
<a class="nl" href="/${STORIES_DIR}/" data-pos="nav-stories"${section === "stories" ? ' aria-current="page"' : ""}>실제 사례</a>
<a class="nl" href="/${GUIDE_DIR}/" data-pos="nav-content"${section === "guide" ? ' aria-current="page"' : ""}>꿀팁</a>
<a class="nl" href="/pricing/" data-pos="nav-price">요금제</a>
</nav>
<button class="nl-m" type="button" aria-expanded="false" aria-label="메뉴 열기" onclick="var h=this.closest('.hdr'),o=h.classList.toggle('open');this.setAttribute('aria-expanded',o);this.setAttribute('aria-label',o?'메뉴 닫기':'메뉴 열기')"><svg class="ic-m" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"></path></svg><svg class="ic-x" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"></path></svg></button>
<a class="kbtn kbtn-sm fbtn" href="/#inquiry" data-pos="guide-header">우리 가게도 무료로 확인하기</a>
</div>
</header>
`;
}

function pageTail(H) {
  return `
${H.foot}

<div class="float" aria-label="카카오톡 상담">
${H.kakao}
</div>
</div>
<script src="/track.js" defer></script>
</body>
</html>
`;
}

const ORG = { "@type": "Organization", "@id": `${SITE}/#org`, name: "토크비", alternateName: "TalkB", url: `${SITE}/`, logo: `${SITE}/logo.png`, sameAs: ["https://www.instagram.com/talkb.co.kr/", "https://www.threads.com/@talkb.co.kr", "https://www.youtube.com/@talkb_kr", "https://blog.naver.com/talkb_kr", "https://www.facebook.com/1364982746705486", "https://pf.kakao.com/_JxlWTX", "https://www.instagram.com/talkb_official/", "https://www.threads.com/@talkb_official"] };
const absImg = (p) => (p ? (p.startsWith("/") ? SITE + p : p) : `${SITE}/og-image.png?v=5`);
const chips = (p) => `<span class="g-chip">${VERTICAL_LABEL[p.vertical]}</span><span class="g-chip k">${KIND_LABEL[p.kind] ?? "가이드"}</span>`;

// 콘텐츠 칸(11/5 사장 "카테고리명은 원래대로 · 가시성") · 사장님이 하려는 일 기준 · 순서 = 화면 순서
export const CATEGORIES = [
  { key: "ads", label: "광고 비용", q: "광고하면 얼마 드나요" },
  { key: "free", label: "돈 안 드는 홍보", q: "돈 안 들이고 무엇을 하나요" },
  { key: "agency", label: "업체 고르기", q: "업체에 맡겨도 되나요" },
  { key: "ai", label: "AI 검색", q: "ChatGPT에 우리 가게가 나오게 하려면" },
  { key: "basic", label: "기본 정리", q: "처음이라 무엇부터 하나요" },
  { key: "case", label: "숫자로 본 효과", q: "진짜 효과가 있나요" },
];
const CAT_KEYS = new Set(CATEGORIES.map((c) => c.key));
let catMap = null;
/** data/content-categories.json { "map": { "slug": "칸 key" } } · 없거나 틀린 값이면 기본 판정 */
function categoryMap() {
  if (catMap) return catMap;
  try { catMap = JSON.parse(readFileSync(join(ROOT, "data", "content-categories.json"), "utf8")).map ?? {}; } catch { catMap = {}; }
  return catMap;
}
export const topicOf = (p) => { const k = categoryMap()[p.slug]; return CAT_KEYS.has(k) ? k : p.kind === "data" || p.kind === "case" ? "case" : "basic"; };
const catOf = (p) => CATEGORIES.find((c) => c.key === topicOf(p));
function card(p) {
  const chipsHtml = p.industry ? chips(p) : `<span class="g-chip">${esc(catOf(p)?.label ?? "기본 정리")}</span><span class="g-chip k">${KIND_LABEL[p.kind] ?? "가이드"}</span>`;
  return `<a class="g-card" href="${pathOf(p)}" data-v="${p.vertical}" data-k="${p.kind}" data-t="${topicOf(p)}"><div class="g-chips" style="margin-top:0">${chipsHtml}</div><h3>${esc(p.title)}</h3><p>${esc(p.lines[0] ?? "")}</p><p class="d">${koDate(p.dateModified)} 수정</p></a>`;
}

/** 관련 글 · 같은 업종 먼저, 그다음 공통 글 · 최대 3개(수정일 최근 순) */
// 관련 글 · 주제 낱말(제목 · 노리는 검색어)이 많이 겹치는 글 먼저 · 같으면 글마다 다른 고정 순서(링크가 몇 편에 몰리지 않게 · 10/21)
const STOP = new Set(["가게", "우리", "사장님", "식당", "카페", "술집", "나오는", "나오려면", "쓰는", "하는", "법", "뜻과", "등록", "사례", "AI", "추천"]);
export function topicWordsOf(title, kws) {
  const words = [String(title ?? ""), ...(Array.isArray(kws) ? kws.map((k) => String(k?.kw ?? "")) : [])].join(" ")
    .replace(/[,·()]/g, " ").split(/\s+/).map((w) => w.replace(/(과|와|의|에|을|를|이|가|은|는)$/, "")).filter((w) => w.length >= 2 && !STOP.has(w));
  return [...new Set(words)];
}
const hashOf = (s) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
function byTopic(p, list) {
  const mine = new Set(p.topicWords ?? []);
  const score = (x) => (x.topicWords ?? []).filter((w) => mine.has(w)).length;
  return [...list].sort((a, b) => score(b) - score(a) || hashOf(p.slug + a.slug) - hashOf(p.slug + b.slug));
}
export function related(p, posts) {
  const others = byTopic(p, posts.filter((x) => x.slug !== p.slug));
  // 후기 글 · 같은 업종 가이드 2 + 다른 후기 1(PLAN-talkb-case-posts §2-7-4) · 모자라면 나머지 글로 채움
  if (p.kind === "case") {
    const guides = others.filter((x) => x.kind !== "case" && (x.vertical === p.vertical || x.vertical === "all")).slice(0, 2);
    const kase = others.filter((x) => x.kind === "case").slice(0, 1);
    const picked = [...guides, ...kase];
    return [...picked, ...others.filter((x) => !picked.includes(x))].slice(0, 3);
  }
  const guidesOnly = others.filter((x) => x.kind !== "case");
  const same = guidesOnly.filter((x) => x.vertical === p.vertical);
  const rest = guidesOnly.filter((x) => x.vertical !== p.vertical && (x.vertical === "all" || p.vertical === "all"));
  const story = others.filter((x) => x.kind === "case").sort((a, b) => Number(b.vertical === p.vertical) - Number(a.vertical === p.vertical))[0];
  return story ? [...[...same, ...rest].slice(0, 2), story] : [...same, ...rest].slice(0, 3);
}

/** 본문 HTML · 후기 글은 {{결과 그림}} 자리에 그래프 · 순위 표 · 캡처(자리가 없으면 본문 끝에) */
function bodyHtml(p) {
  // 손으로 짠 본문(11/5 · "토크비가 하는 일"처럼 칸 상자 · 두 칸 비교가 있는 페이지) · data/pages/{slug}.html 이 있으면 그걸 쓴다
  //   머리 · 글쓴이 · 상담 · FAQ · 구조화 데이터는 다른 글과 같은 틀 · DB body_md 는 llms · 검색 요약용으로 그대로 둔다
  const page = join(ROOT, "data", "pages", `${p.slug}.html`);
  if (SLUG_RE.test(p.slug) && existsSync(page)) return readFileSync(page, "utf8");
  const html = mdToHtml(p.body_md);
  if (!p.case) return html;
  const mark = `<p>${esc(RESULT_MARK)}</p>`;
  return html.includes(mark) ? html.split(mark).join(caseResult(p)) : `${html}\n${caseResult(p)}`;
}

export function renderPost(H, p, posts) {
  const url = urlOfP(p);
  const title = `${p.title} | 토크비(TalkB)`;
  const desc = metaDescription(p.lines);
  // 공유 그림(11/5 · 14편이 모두 기본 og-image 였음) · 표지 → 글마다 만든 그림(scripts/make-og.cjs) → 기본
  const og = `/images/og/${p.slug}.png`;
  const image = absImg(p.cover || (existsSync(join(ROOT, "images", "og", `${p.slug}.png`)) ? og : null));
  const rel = related(p, posts);
  const ld = [
    {
      "@context": "https://schema.org", "@type": "Article", "@id": `${url}#article`, headline: p.title, description: desc,
      datePublished: p.datePublished, dateModified: p.dateModified, inLanguage: "ko",
      // 글쓴이 '토크비 팀'을 회사 엔티티(#org · sameAs 있음)에 잇는다(11/5 · 떨어진 이름뿐이었음)
      author: writerLd(), publisher: ORG, image: [image], mainEntityOfPage: { "@type": "WebPage", "@id": url },
      ...(p.case?.place ? { about: { "@type": "Restaurant", name: p.case.place.name, ...(p.case.place.locality ? { address: { "@type": "PostalAddress", addressLocality: p.case.place.locality, addressCountry: "KR" } } : {}) } } : {}),
      ...(p.case ? { keywords: ["AI 검색 최적화", "ChatGPT 추천", INDUSTRY_LABEL[p.industry] ?? ""].filter(Boolean).join(", ") } : p.keywords?.length ? { keywords: p.keywords.join(", ") } : {}),
    },
    { "@context": "https://schema.org", "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: p.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "토크비", item: `${SITE}/` },
        ...(p.industry ? [
          { "@type": "ListItem", position: 2, name: "실제 사례", item: `${SITE}/${STORIES_DIR}/` },
          { "@type": "ListItem", position: 3, name: INDUSTRY_LABEL[p.industry], item: `${SITE}/${STORIES_DIR}/${p.industry}/` },
        ] : [{ "@type": "ListItem", position: 2, name: "꿀팁", item: `${SITE}/${GUIDE_DIR}/` }]),
        { "@type": "ListItem", position: p.industry ? 4 : 3, name: p.title, item: url },
      ],
    },
  ];
  const head = pageHead(H, { title, desc, canonical: url, robots: "index, follow, max-snippet:-1, max-image-preview:large", ogType: "article", image, imageAlt: p.cover ? p.cover_alt : p.title, ld, section: p.industry ? "stories" : "guide" });
  const main = `<main class="g-main">
<article class="wrap"><div class="g-art">
<nav class="g-crumb" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">›</span>${p.industry ? `<a href="/${STORIES_DIR}/">실제 사례</a><span aria-hidden="true">›</span><a href="/${STORIES_DIR}/${p.industry}/">${esc(INDUSTRY_LABEL[p.industry])}</a>` : `<a href="/${GUIDE_DIR}/">꿀팁</a>`}</nav>
<div class="g-chips">${p.industry ? chips(p) : `<span class="g-chip">${esc(catOf(p)?.label ?? "기본 정리")}</span><span class="g-chip k">${KIND_LABEL[p.kind] ?? "가이드"}</span>`}</div>
<h1 class="g-h1">${esc(p.title)}</h1>
<p class="g-by"><img class="g-face" src="${WRITER.photo}" width="28" height="28" alt="" aria-hidden="true" loading="eager" decoding="async"><span>${esc(WRITER.name)} ${esc(WRITER.role)} · <time datetime="${p.dateModified}">${koDate(p.dateModified)} 수정</time></span></p>
${p.case ? caseHero(p) : ""}${p.cover ? `<img class="g-cover" src="${esc(p.cover)}" alt="${esc(p.cover_alt)}" loading="eager" decoding="async">\n` : ""}<div class="g-sum"><b>세 줄 요약</b><ul>${p.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>
${chartsSection(p)}<div class="g-body">
${bodyHtml(p)}
</div>
${writerBox()}
<div class="g-cta"><p>우리 가게도 AI가 추천하는지<br>무료 리포트로 확인해 보세요.</p><a class="kbtn kbtn-lg fbtn" href="/#inquiry" data-pos="guide-cta">우리 가게도 무료로 확인하기</a></div>
<section class="g-sec" aria-labelledby="g-faq"><h2 id="g-faq">자주 묻는 질문</h2>
${p.faq.map((f) => `<details class="faq"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n")}
</section>
${rel.length ? `<section class="g-sec" aria-labelledby="g-rel"><h2 id="g-rel">같이 읽으면 좋은 글</h2><div class="g-cards">${rel.map(card).join("")}</div></section>\n` : ""}</div></article>
</main>`;
  return head + main + pageTail(H);
}

// ── 목록 페이지 설명 글(10/21 사장 "이 페이지가 뭔지 정의 · AI가 더 잘 찾아오게") · 화면 본문과 FAQPage 구조화 데이터가 같은 문장 ──
const GUIDE_DEF = "식당, 카페, 술집 사장님이 오늘 바로 해 볼 수 있는 일을 모았습니다. 네이버, 구글 검색과 ChatGPT 같은 AI 답에 우리 가게가 나오게 하는 방법입니다.";
// 다루는 주제 묶음 · 위 칸과 같은 묶음(11/5)
const GUIDE_INTRO = (posts) => {
  const groups = CATEGORIES.map((c) => ({ ...c, list: posts.filter((p) => topicOf(p) === c.key) })).filter((g) => g.list.length);
  return [
    { h: "토크비 꿀팁은 무엇인가요", html: `<p>손님은 검색창이나 ChatGPT에 "주차 되는 고깃집", "콘센트 있는 카페"처럼 물어봅니다. 그때 우리 가게가 답에 들어가려면 무엇을 하면 되는지, 사장님 말로 풀어 쓴 글입니다. 마케팅 용어를 몰라도 읽을 수 있게 썼습니다.</p>` },
    // 글 제목을 다시 늘어놓지 않음(위 카드와 헷갈림 · 10/21)
    { h: "어떤 주제를 다루나요", html: `<ul>${groups.map((g) => `<li><b>${esc(g.label)}</b>: ${esc(g.q)} · 글 ${g.list.length}편</li>`).join("")}</ul>` },
    { h: "글은 어떻게 만드나요", html: `<p>네이버, 구글, OpenAI, Anthropic이 직접 공개한 안내 문서를 읽고, 거기 적힌 내용만 쉬운 말로 옮깁니다. 글 끝에는 원문 링크를 붙입니다.</p><p>토크비는 손님이 물을 만한 질문을 매주 ChatGPT에 직접 물어보고 있습니다. 그렇게 측정한 결과도 글에 씁니다. 새 글은 매주 월요일과 목요일에 올라옵니다.</p>` },
  ];
};
// 사장님 이야기 질문은 이야기가 1편 이상일 때만(없는 걸 있다고 하지 않게)
const GUIDE_FAQ_ALL = [
  { q: "토크비 꿀팁은 누구를 위한 글인가요?", a: "식당 · 카페 · 술집을 운영하는 사장님을 위한 글입니다. 마케팅 용어를 몰라도 읽을 수 있게 쉬운 말로 쓰고, 오늘 바로 해 볼 수 있는 일을 먼저 적습니다." },
  { q: "SEO, AEO, GEO는 무엇이 다른가요?", a: "SEO는 검색 결과 목록에 가게가 잘 보이게 하는 일입니다. AEO는 검색 결과 위에 바로 뜨는 답에, GEO는 ChatGPT 같은 AI가 만든 답에 가게가 들어가게 하는 일입니다. 셋 다 가게 정보를 정확하게 적어 두는 것에서 시작합니다." },
  { stories: true, q: "실제로 AI 추천이 달라진 가게가 있나요?", a: "있습니다. 매주 같은 질문으로 ChatGPT 추천을 확인한 가게들의 기록을 실제 사례(talkb.co.kr/stories/)에 업종별로 모았습니다." },
];
const guideFaq = (hasStories) => GUIDE_FAQ_ALL.filter((x) => hasStories || !x.stories);
/** 목록 페이지 설명 칸 · 소제목(질문) + 본문 + FAQ */
function hubIntro(sections, faq) {
  // 목록과 떼어 보이게 상자로(10/21 사장 "글 목록이랑 헷갈려")
  return `<section class="g-about" aria-label="이 페이지 소개"><p class="g-about-k">이 페이지 소개</p>
<div class="g-body">
${sections.map((s) => `<h2>${esc(s.h)}</h2>\n${s.html}`).join("\n")}
</div>
</section>${faq.length ? `
<section class="g-sec" aria-labelledby="g-hub-faq"><h2 id="g-hub-faq">자주 묻는 질문</h2>
${faq.map((f) => `<details class="faq"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n")}
</section>` : ""}`;
}

export function renderList(H, all) {
  // 가이드 목록은 가이드 글만 · 사장님 이야기는 /stories/ 로
  const posts = all.filter((p) => !p.industry);
  const hasStories = all.some((p) => p.industry);
  const url = `${SITE}/${GUIDE_DIR}/`;
  const title = "식당·카페·술집 사장님 꿀팁 | 토크비(TalkB)";
  const desc = GUIDE_DEF;
  const sorted = [...posts].sort((a, b) => (a.dateModified < b.dateModified ? 1 : -1));
  const ld = sorted.length ? [
    { "@context": "https://schema.org", "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: guideFaq(hasStories).map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a } })) },
    { "@context": "https://schema.org", "@type": "CollectionPage", "@id": `${url}#page`, url, name: "식당·카페·술집 사장님 꿀팁", description: desc, inLanguage: "ko", publisher: ORG, about: ["SEO", "AEO", "GEO", "AI 검색 최적화", "네이버 검색", "구글 비즈니스 프로필"],
      mainEntity: { "@type": "ItemList", itemListElement: sorted.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: urlOfP(p), name: p.title })) } },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "토크비", item: `${SITE}/` }, { "@type": "ListItem", position: 2, name: "꿀팁", item: url }] },
  ] : [];
  const head = pageHead(H, { title, desc, canonical: url, robots: sorted.length ? "index, follow, max-snippet:-1, max-image-preview:large" : "noindex, follow", ogType: "website", image: `${SITE}/og-image.png?v=5`, imageAlt: "식당·카페·술집 사장님 꿀팁", ld });
  const body = sorted.length
    ? (() => {
      const groups = CATEGORIES.map((c) => ({ ...c, list: sorted.filter((p) => topicOf(p) === c.key) })).filter((g) => g.list.length);
      return `<nav class="g-cats" aria-label="주제 고르기" id="gTabs"><div class="g-cats-row">
<a class="g-cat-tab" href="#cat-all" data-f="" aria-current="true">전체</a>${groups.map((g) => `<a class="g-cat-tab" href="#cat-${g.key}" data-f="${g.key}">${esc(g.label)}</a>`).join("")}
</div></nav>
${sorted.some((p) => p.slug === "how-talkb-works") ? `<a class="g-first" href="/${GUIDE_DIR}/how-talkb-works/"><b>처음 오셨다면</b><span>GEO 마케팅, 토크비는 이렇게 합니다 ›</span></a>` : ""}
<div id="cat-all">${groups.map((g) => `<section class="g-cat" id="cat-${g.key}" data-t="${g.key}" aria-labelledby="cat-h-${g.key}">
<div class="g-cat-h"><h2 id="cat-h-${g.key}">${esc(g.label)}</h2><p>${esc(g.q)}</p><span class="n">글 ${g.list.length}편</span></div>
<div class="g-cards">${g.list.map(card).join("")}</div>
</section>`).join("\n")}</div>
<script>
(function(){
  var nav = document.getElementById("gTabs"); if (!nav) return;
  // 위에 붙는 머리 메뉴(.hdr) 바로 아래에 붙게 · 휴대폰 57px · PC 65px
  var hdr = document.querySelector(".hdr"); function pin(){ nav.style.top = (hdr ? hdr.getBoundingClientRect().height : 0) + "px"; } pin(); addEventListener("resize", pin);
  // 휴대폰에서 옆으로 더 있으면 오른쪽 끝을 흐리게(넘길 수 있다는 표시)
  var row = nav.querySelector(".g-cats-row"); function fade(){ row.classList.toggle("more", row.scrollLeft + row.clientWidth < row.scrollWidth - 4); } fade(); row.addEventListener("scroll", fade, { passive: true }); addEventListener("resize", fade);
  var tabs = nav.querySelectorAll(".g-cat-tab"), secs = document.querySelectorAll(".g-cat");
  function apply(f){
    secs.forEach(function(s){ s.hidden = !!f && s.getAttribute("data-t") !== f; });
    tabs.forEach(function(b){ if (b.getAttribute("data-f") === f) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
  }
  nav.addEventListener("click", function(e){ var b = e.target.closest(".g-cat-tab"); if (!b) return; e.preventDefault(); apply(b.getAttribute("data-f")); b.scrollIntoView({ block: "nearest", inline: "center" }); });
  var h = (location.hash || "").replace("#cat-", ""); if (h && h !== "all" && document.getElementById("cat-" + h)) apply(h);
})();
</script>`;
    })()
    : `<p class="g-empty">첫 글을 준비하고 있어요.</p>`;
  const main = `<main class="g-main">
<div class="wrap">
<nav class="g-crumb" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">›</span><span>꿀팁</span></nav>
<h1 class="g-h1">식당·카페·술집 사장님 꿀팁</h1>
<p class="lead" style="margin-top:12px">ChatGPT, 네이버에 우리 가게가 나오게 하는 방법을 모았어요.</p>
${body}
${sorted.length ? hubIntro(GUIDE_INTRO(sorted), guideFaq(hasStories)) : ""}
<div class="g-cta"><p>우리 가게도 AI가 추천하는지<br>무료 리포트로 확인해 보세요.</p><a class="kbtn kbtn-lg fbtn" href="/#inquiry" data-pos="guide-list-cta">우리 가게도 무료로 확인하기</a></div>
</div>
</main>`;
  return head + main + pageTail(H);
}

/** 사이트맵 · <!-- guide:start --> 묶음을 지우고 1편 이상이면 다시 넣는다(다른 항목은 그대로) */
export function applySitemap(sm, posts) {
  let out = sm.replace(/\n?[ \t]*<!-- guide:start[\s\S]*?<!-- guide:end -->[ \t]*\n?/, "\n");
  if (out !== sm) out = out.replace(/\n\n(\s*<\/urlset>)/, "\n$1");
  if (!posts.length) return out === sm ? sm : out;
  const latest = posts.reduce((a, p) => (p.dateModified > a ? p.dateModified : a), "");
  const block = [
    "  <!-- guide:start · scripts/build-posts.mjs 가 만든다(게시 글 1편 이상일 때만) -->",
    `  <url>\n    <loc>${SITE}/${GUIDE_DIR}/</loc>\n    <lastmod>${ymd(latest)}</lastmod>\n  </url>`,
    ...posts.map((p) => `  <url>\n    <loc>${urlOfP(p)}</loc>\n    <lastmod>${ymd(p.dateModified)}</lastmod>\n  </url>`),
    // 사장님 이야기 목록 · 글이 있는 업종만
    ...(() => {
      const hubs = caseHubs(posts).filter((h) => h.posts.length);
      if (!hubs.length) return [];
      const last = (ps) => ps.reduce((a, p) => (p.dateModified > a ? p.dateModified : a), "");
      return [`  <url>\n    <loc>${SITE}/${STORIES_DIR}/</loc>\n    <lastmod>${ymd(last(hubs.flatMap((h) => h.posts)))}</lastmod>\n  </url>`,
        ...hubs.map((h) => `  <url>\n    <loc>${SITE}/${STORIES_DIR}/${h.key}/</loc>\n    <lastmod>${ymd(last(h.posts))}</lastmod>\n  </url>`)];
    })(),
    "  <!-- guide:end -->",
  ].join("\n");
  return out.replace(/\n?<\/urlset>/, `\n${block}\n</urlset>`);
}

/** llms.txt "가이드 글" 섹션 · 0편이면 빈 문자열 */
export function llmsSection(posts) {
  if (!posts.length) return "";
  const sorted = [...posts].sort((a, b) => (a.dateModified < b.dateModified ? 1 : -1));
  const line = (p) => `- ${p.title}: ${urlOfP(p)} · ${p.lines[0] ?? ""}`;
  // 사장님 이야기(후기 글 · /stories/)는 따로 묶는다 · manifest 폴백에는 industry 가 없어 주소(path)로 가른다
  const isStory = (p) => !!p.industry || String(p.path ?? "").startsWith(`/${STORIES_DIR}/`);
  const g = sorted.filter((p) => !isStory(p)), s = sorted.filter(isStory);
  return (g.length ? `\n\n## 꿀팁(식당 · 카페 · 술집 사장님 글)\n\n- 목록: ${SITE}/${GUIDE_DIR}/\n${g.map(line).join("\n")}` : "")
    + (s.length ? `\n\n## 실제 사례(업종별 AI 검색 노출 결과)\n\n- 목록: ${SITE}/${STORIES_DIR}/\n${hubStat(s) ? `- ${hubStat(s)} · ${hubStatNote(s)}\n` : ""}${s.map(line).join("\n")}` : "");
}

/** 예전에 만든 글 페이지 중 이번에 안 만든 것 → 지우지 않고 noindex */
//   keep: 이번에 만든 글 주소(pathOf) · /guide/{slug}/ 와 후기 글 /guide/case/{업종}/{slug}/ 둘 다 본다(업종 목록 페이지는 글이 아님)
// isHeld(slug) = 순서표에서 아직 기다리는 글(잠깐 내린 글) · noindex 대신 302 로 돌린다(11/12 네이버 웹마스터 가이드 "웹 페이지의 이동":
//   잠시 페이지를 변경할 때는 302 · 응답이 없으면 삭제된 것으로 판단해 기존 정보를 지울 수 있음) · held 에 주소를 모은다
function demoteStale(outRoot, keep, isHeld = () => false, held = []) {
  const dir = join(outRoot, GUIDE_DIR);
  if (!existsSync(dir)) return [];
  const out = [];
  const demote = (f, name) => {
    if (!existsSync(f)) return;
    const slug = name.split("/").pop();
    if (isHeld(slug)) { held.push(name.includes("/") ? `/${name}/` : `/${GUIDE_DIR}/${name}/`); return; }
    const t = readFileSync(f, "utf8");
    const t2 = t.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex, follow">');
    if (t2 !== t) writeFileSync(f, t2);
    out.push(name);
  };
  const subdirs = (p) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);
  for (const name of subdirs(dir)) if (!keep.has(`/${GUIDE_DIR}/${name}/`)) demote(join(dir, name, "index.html"), name);
  const sdir = join(outRoot, STORIES_DIR);
  for (const ind of subdirs(sdir)) for (const slug of subdirs(join(sdir, ind))) {
    if (!keep.has(`/${STORIES_DIR}/${ind}/${slug}/`)) demote(join(sdir, ind, slug, "index.html"), `${STORIES_DIR}/${ind}/${slug}`);
  }
  return out;
}

// ── 사장님 이야기(후기 글) 업종 목록 · /guide/case/ 와 /guide/case/{업종}/ 을 업종마다 미리 만든다 ──
//   글이 0편인 업종은 "준비하고 있어요" + noindex · 사이트맵에서 빠짐 · 글이 올라가면 다음 빌드에서 바로 열린다
/** 목록 머리 숫자 · 매주 ChatGPT에 같은 질문을 물어 센 가게 N곳 · 평균 추천률 시작 → 지금(각 글 data_snapshot) */
export function hubStat(list) {
  const ss = list.map((p) => p.case?.snap).filter(Boolean);
  if (!ss.length) return "";
  const avg = (k) => pctText(ss.reduce((n, s) => n + Number(s.n[k] || 0), 0) / ss.length);
  return `매주 ChatGPT에 같은 질문을 물어 확인한 가게 ${ss.length}곳 · 평균 추천률 ${avg("start")}% → ${avg("now")}%`;
}
/** 위 평균의 기준 한 줄(12/28) · llms.txt 대표 매장 평균(최근 7일)과 가게 · 기간이 달라 무엇을 견준 값인지 함께 적는다 */
export function hubStatNote(list) {
  const ss = list.map((p) => p.case?.snap).filter((s) => s?.period?.to);
  if (!ss.length) return "";
  const month = (s, back) => { const d = new Date(`${String(s.period.to).slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 7); };
  const from = ss.map((s) => month(s, 27)).sort()[0], to = ss.map((s) => month(s, 0)).sort().at(-1);
  const ko = (m, y = true) => `${y ? `${m.slice(0, 4)}년 ` : ""}${Number(m.slice(5))}월`;
  const span = from === to ? ko(from) : `${ko(from)}~${ko(to, from.slice(0, 4) !== to.slice(0, 4))}`;
  return `첫 측정 주와 글에 적은 기간의 마지막 4주(${span})를 견준 숫자입니다. 추천률은 매주 달라져서 지금 숫자와 다를 수 있습니다.`;
}
// 사장님 이야기 목록 설명 글 · 무엇인지 · 숫자를 어떻게 재는지(GEO · AEO 인용용 정의 문장)
const STORY_INTRO = (label) => [
  { h: label ? `${label} 실제 사례는 무엇인가요` : "토크비 실제 사례는 무엇인가요",
    html: `<p>${label ? `${esc(label)} 가게가` : "식당, 카페, 술집이"} ChatGPT 추천에 나오기까지 무엇을 했고, 숫자가 어떻게 달라졌는지 실제 측정 기록으로 적었습니다. 처음엔 어땠는지, 토크비가 무엇을 했는지, 추천률이 얼마나 올랐는지, ChatGPT가 실제로 한 답까지 담았습니다.</p>` },
  { h: "추천률은 어떻게 측정하나요",
    html: "<p>추천률은 손님이 물을 만한 같은 질문을 매주 ChatGPT에 직접 물어, 답에 그 가게가 나온 비율입니다. 질문에는 가게 이름을 넣지 않고 \"동네 + 상황 + 메뉴\"처럼 실제 손님 말투로 묻습니다. 글에 적힌 숫자는 모두 이 측정 기록에서 나온 값이고, 글마다 측정 기간과 근거 답 수를 함께 적습니다.</p>" },
];
const STORY_FAQ = [
  { q: "가게 이름이 가려진 글은 왜 그런가요?", a: "실명 공개에 동의한 가게만 이름을 씁니다. 동의가 없으면 \"동네 ○○ 업종\"처럼 가려서 씁니다. 숫자와 내용은 같습니다." },
  { q: "사장님 말은 어떻게 받은 건가요?", a: "사장님이 직접 보내 준 후기를 고치지 않고 그대로 옮깁니다. 후기가 없는 가게는 그 칸을 비워 둡니다." },
  { q: "우리 가게도 이렇게 오를 수 있나요?", a: "가게와 동네, 질문에 따라 다릅니다. 약속할 수는 없고, 지금 우리 가게가 ChatGPT 답에 나오는지는 무료 리포트로 먼저 확인할 수 있습니다." },
];

export function caseHubs(posts) {
  const cases = posts.filter((p) => p.kind === "case" && p.industry);
  return CASE_INDUSTRIES.map(([key, label]) => ({ key, label, posts: cases.filter((p) => p.industry === key) }));
}
export function renderCaseHub(H, hub, all) {
  const isRoot = !hub;
  const list = isRoot ? all.filter((p) => p.kind === "case" && p.industry) : hub.posts;
  const path = isRoot ? `/${STORIES_DIR}/` : `/${STORIES_DIR}/${hub.key}/`;
  const url = `${SITE}${path}`;
  const name = isRoot ? "실제 사례 · 업종별 AI 검색 노출 결과" : `${hub.label} 실제 사례`;
  const title = `${name} | 토크비(TalkB)`;
  const desc = isRoot
    ? "식당 · 카페 · 술집 사장님 가게가 ChatGPT 추천에 나오기까지 토크비가 한 일과 달라진 숫자를 업종별로 모았어요."
    : `${hub.label} 사장님 가게가 ChatGPT 추천에 나오기까지 토크비가 한 일과 달라진 숫자를 모았어요.`;
  const sorted = [...list].sort((a, b) => (a.dateModified < b.dateModified ? 1 : -1));
  const ld = sorted.length ? [
    ...(isRoot ? [{ "@context": "https://schema.org", "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: STORY_FAQ.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a } })) }] : []),
    { "@context": "https://schema.org", "@type": "CollectionPage", "@id": `${url}#page`, url, name, description: desc, inLanguage: "ko", publisher: ORG,
      mainEntity: { "@type": "ItemList", itemListElement: sorted.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: urlOfP(p), name: p.title })) } },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "토크비", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "실제 사례", item: `${SITE}/${STORIES_DIR}/` },
      ...(isRoot ? [] : [{ "@type": "ListItem", position: 3, name: hub.label, item: url }]),
    ] },
  ] : [];
  const head = pageHead(H, { title, desc, canonical: url, robots: sorted.length ? "index, follow, max-snippet:-1, max-image-preview:large" : "noindex, follow", ogType: "website", image: `${SITE}/og-image.png?v=5`, imageAlt: name, ld, section: "stories" });
  const hubs = caseHubs(all);
  // 업종 칸(11/5 사장 "사장님 이야기에도 업종별 카테고리 저런 식으로") · 콘텐츠 목록과 같은 모양 · 업종마다 따로 페이지라 칸은 진짜 링크
  const live = hubs.filter((h) => h.posts.length);
  const nav = live.length ? `<nav class="g-cats" aria-label="업종 고르기" id="gTabs"><div class="g-cats-row">
<a class="g-cat-tab" href="/${STORIES_DIR}/"${isRoot ? ' aria-current="page"' : ""}>전체</a>${live.map((h) => `<a class="g-cat-tab" href="/${STORIES_DIR}/${h.key}/"${!isRoot && h.key === hub.key ? ' aria-current="page"' : ""}>${esc(h.label)}</a>`).join("")}
</div></nav>
<script>
(function(){
  var nav = document.getElementById("gTabs"); if (!nav) return;
  var hdr = document.querySelector(".hdr"); function pin(){ nav.style.top = (hdr ? hdr.getBoundingClientRect().height : 0) + "px"; } pin(); addEventListener("resize", pin);
  var row = nav.querySelector(".g-cats-row"); function fade(){ row.classList.toggle("more", row.scrollLeft + row.clientWidth < row.scrollWidth - 4); } fade(); row.addEventListener("scroll", fade, { passive: true }); addEventListener("resize", fade);
  var cur = row.querySelector('[aria-current="page"]'); if (cur && cur.offsetLeft + cur.offsetWidth > row.clientWidth) row.scrollLeft = cur.offsetLeft - 16;
})();
</script>` : "";
  // 전체 보기는 업종마다 제목 · 글 수 · 카드 묶음(콘텐츠 목록과 같은 모양) · 업종 페이지는 그 업종 묶음 하나
  const groupsHtml = (isRoot ? live : [hub]).filter((h) => h.posts.length).map((h) => `<section class="g-cat" aria-labelledby="st-h-${h.key}">
<div class="g-cat-h"><h2 id="st-h-${h.key}">${isRoot ? `<a href="/${STORIES_DIR}/${h.key}/" style="color:inherit">${esc(h.label)}</a>` : esc(h.label)}</h2><p>${esc(h.label)} 가게의 식당 마케팅 사례</p><span class="n">사례 ${h.posts.length}편</span></div>
<div class="g-cards">${[...h.posts].sort((a, b) => (a.dateModified < b.dateModified ? 1 : -1)).map(card).join("")}</div>
</section>`).join("\n");
  const main = `<main class="g-main">
<div class="wrap">
<nav class="g-crumb" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">›</span>${isRoot ? "<span>실제 사례</span>" : `<a href="/${STORIES_DIR}/">실제 사례</a><span aria-hidden="true">›</span><span>${esc(hub.label)}</span>`}</nav>
<h1 class="g-h1">${esc(name)}</h1>
<p class="lead" style="margin-top:12px">${esc(desc)}</p>
${sorted.length ? `<p style="margin-top:10px;font-size:16px;font-weight:700">${esc(hubStat(sorted))}</p>${hubStatNote(sorted) ? `<p style="margin-top:4px;font-size:14px;color:#4E5968;word-break:keep-all">${esc(hubStatNote(sorted))}</p>` : ""}` : ""}
${nav}
${sorted.length ? `${groupsHtml}${hubIntro(STORY_INTRO(isRoot ? null : hub.label), isRoot ? STORY_FAQ : [])}` : `<p class="g-empty">${isRoot ? "첫 사례를 준비하고 있어요." : `${esc(hub.label)} 실제 사례를 준비하고 있어요.`}</p>`}
<div class="g-cta"><p>우리 가게도 AI가 추천하는지<br>무료 리포트로 확인해 보세요.</p><a class="kbtn kbtn-lg fbtn" href="/#inquiry" data-pos="case-hub-cta">우리 가게도 무료로 확인하기</a></div>
</div>
</main>`;
  return head + main + pageTail(H);
}

/**
 * 렌더 · rows(DB 줄) → outRoot/guide/ 에 쓰고 게시 목록을 돌려준다
 *   log: 건너뛴 글 · noindex 로 바꾼 글
 */
/** data/publish-queue.json · { "slug": "YYYY-MM-DD" 또는 "YYYY-MM-DDTHH:MM"(KST · 11/5 하루에 나눠 올리기) } · 없거나 깨졌으면 빈 표(순서 없이 바로) */
export function loadQueue(root = ROOT) {
  try {
    const j = JSON.parse(readFileSync(join(root, "data", "publish-queue.json"), "utf8"));
    return Object.fromEntries(Object.entries(j.queue ?? {}).filter(([k, v]) => SLUG_RE.test(k) && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(String(v))));
  } catch { return {}; }
}
/** 순서표 값이 아직 안 왔나 · 날짜만이면 그날 0시부터, 시각이 있으면 그 시각부터(KST) */
export function queueWaiting(at, now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600000).toISOString();
  return at.length > 10 ? at > k.slice(0, 16) : at > k.slice(0, 10);
}
/** 본문 속 글 링크 중 아직 안 올라간 글은 링크를 빼고 글자만 남긴다(11/5 · 나눠 올리는 동안 404 링크가 생기지 않게 · 올라가면 다음 빌드에서 링크로) */
/** 잠깐 내린 글 302(11/12 네이버 권고) · vercel.json 맨 앞에 넣고, 지난번에 넣은 주소(data/held-302.json)는 먼저 걷어 낸다 · 다시 올라가면 다음 빌드에서 빠진다
 *  302 = 임시 이동 · 네이버가 원래 페이지 정보를 지우지 않게 · 도착은 목록(/content/ · 사장님 이야기는 /stories/) */
export function syncHeldRedirects(outRoot, held) {
  const vf = join(outRoot, "vercel.json");
  if (!existsSync(vf)) return "";
  const rf = join(outRoot, "data", "held-302.json");
  let prev = [];
  try { prev = JSON.parse(readFileSync(rf, "utf8")).sources ?? []; } catch { prev = []; }
  const raw = readFileSync(vf, "utf8");
  const v = JSON.parse(raw);
  const add = [...new Set(held)].sort().flatMap((p) => {
    const dest = p.startsWith(`/${STORIES_DIR}/`) ? `/${STORIES_DIR}/` : `/${GUIDE_DIR}/`;
    return [p, p.replace(/\/$/, "")].map((source) => ({ source, destination: dest, statusCode: 302 }));
  });
  v.redirects = [...add, ...(v.redirects ?? []).filter((r) => !prev.includes(r.source))];
  const next = JSON.stringify(v, null, 2) + "\n";
  if (next !== raw) writeFileSync(vf, next);
  mkdirSync(join(outRoot, "data"), { recursive: true });
  const rec = JSON.stringify({ _comment: "build-posts.mjs syncHeldRedirects 가 관리 · 잠깐 내린 글 302 주소(손으로 고치지 말 것)", sources: add.map((r) => r.source) }, null, 2) + "\n";
  if (!existsSync(rf) || readFileSync(rf, "utf8") !== rec) writeFileSync(rf, rec);
  return add.length ? `잠깐 내린 글 302: ${held.join(", ")}` : "";
}

export function unlinkUnbuilt(html, posts) {
  const live = new Set(posts.map((x) => pathOf(x)));
  // 글 주소 꼴만(/content/{slug}/ · /stories/{업종}/{slug}/) · 목록 주소(/content/ · /stories/ · /stories/{업종}/)는 그대로
  const postPath = /^\/content\/[a-z0-9-]+\/$|^\/stories\/[a-z]+\/[a-z0-9-]+\/$/;
  return html.replace(/<a href="(\/(?:content|stories)\/[^"]*)">([\s\S]*?)<\/a>/g, (m, href, text) => (postPath.test(href) && !live.has(href) ? text : m));
}

export function buildGuide({ root = ROOT, outRoot = ROOT, rows, stores, consents, partnerNames, now, assets = new Map(), log = console.log }) {
  const H = homeParts(root);
  const ready = [];
  // 게시 순서표(11/5 · 14편이 같은 1분에 한꺼번에 올라간 일) · 아직 게시 전(published_at 없음)인 승인 글은 순서표 날짜(KST) 전에 만들지 않는다
  const queue = loadQueue(root);
  for (const r of rows) {
    const at = queue[r.slug];
    if (!r.published_at && at && queueWaiting(at, now ?? new Date())) { log(`글 대기 · ${r.slug} · 순서표 ${at}`); continue; }
    const res = preparePost(r, { stores, consents, partnerNames, now });
    if (res.ok) ready.push(res.post);
    else log(`글 건너뜀 · ${res.slug || res.id} · ${res.why.join(" / ")}`);
  }
  const slugs = new Set();
  const posts = ready.filter((p) => (slugs.has(pathOf(p)) ? (log(`글 건너뜀 · ${p.slug} · 같은 주소 중복`), false) : (slugs.add(pathOf(p)), true)));
  mkdirSync(join(outRoot, GUIDE_DIR), { recursive: true });
  // 머리 메뉴 '사장님 이야기'는 이야기가 1편 이상일 때만
  H.hasStories = posts.some((p) => p.industry);
  for (const p of posts) {
    mkdirSync(dirOf(outRoot, p), { recursive: true });
    // 후기 글 캡처 · 받은 것만 쓰고(ok) 못 받은 장은 화면에서 뺀다 · 안 쓰는 예전 answer-N.png 는 지운다
    if (p.case) {
      for (const c of p.case.captures) {
        const buf = c.path ? assets.get(c.path) : null;
        c.ok = !!buf;
        // 그림 높이는 답 길이에 맞춰 달라진다(11/5) · PNG 머리에서 실제 크기를 읽는다
        if (buf && buf.length > 24 && buf.readUInt32BE(12) === 0x49484452) { c.w = buf.readUInt32BE(16); c.h = buf.readUInt32BE(20); }
        if (buf) writeFileSync(dirOf(outRoot, p, c.file), buf);
        else log(`후기 글 캡처 빠짐 · ${p.slug} · ${c.file}`);
      }
      for (let i = p.case.captures.length + 1; i <= 3; i++) rmSync(dirOf(outRoot, p, `answer-${i}.png`), { force: true });
    }
    writeFileSync(dirOf(outRoot, p, "index.html"), unlinkUnbuilt(renderPost(H, p, posts), posts));
    // 그래프 · 그릴 숫자가 없어졌으면 예전 파일을 지운다(페이지가 더 이상 가리키지 않음) · 후기 글은 추천률 그래프를 trend.svg 로
    const caseTrend = p.case?.snap?.trend?.length ? caseTrendSvg(p.case.snap.trend) : null;
    for (const [file, ch] of [["trend.svg", caseTrend ?? p.charts?.trend], ["volume.svg", p.charts?.volume]]) {
      const f = dirOf(outRoot, p, file);
      if (ch) writeFileSync(f, ch.svg);
      else rmSync(f, { force: true });
    }
    // 글마다 다른 '숫자로 보기' 그림(data/post-numbers.json)
    for (const x of numbersFiles(p)) writeFileSync(dirOf(outRoot, p, x.file), x.svg);
  }
  writeFileSync(join(outRoot, GUIDE_DIR, "index.html"), renderList(H, posts));
  // 예전 공통 그림(10/21 하루) · 이제 글마다 따로
  for (const old of ["ai-usage-trend.svg", "ai-usage-apps.svg"]) rmSync(join(outRoot, GUIDE_DIR, old), { force: true });
  // 사장님 이야기 업종 목록(글 0편이어도 미리 · noindex)
  mkdirSync(join(outRoot, STORIES_DIR), { recursive: true });
  writeFileSync(join(outRoot, STORIES_DIR, "index.html"), renderCaseHub(H, null, posts));
  for (const hub of caseHubs(posts)) {
    mkdirSync(join(outRoot, STORIES_DIR, hub.key), { recursive: true });
    writeFileSync(join(outRoot, STORIES_DIR, hub.key, "index.html"), renderCaseHub(H, hub, posts));
  }
  const held = [];
  const isHeld = (slug) => !!queue[slug] && queueWaiting(queue[slug], now ?? new Date());
  const stale = demoteStale(outRoot, slugs, isHeld, held);
  if (stale.length) log(`예전 글 페이지 noindex 로 둠: ${stale.join(", ")}`);
  const heldNote = syncHeldRedirects(outRoot, held);
  if (heldNote) log(heldNote);
  log(`가이드 글 ${posts.length}편 생성${posts.length ? "" : " · 목록 noindex"}`);
  return posts;
}

/** 게시 목록 기록(커밋됨) · 상태 전환과 DB 실패 때 폴백이 읽는다 */
export function writeManifest(posts) {
  const m = { posts: posts.map((p) => ({ id: p.id, slug: p.slug, title: p.title, line1: p.lines[0] ?? "", vertical: p.vertical, kind: p.kind, status: p.status, datePublished: p.datePublished, dateModified: p.dateModified, storeId: p.storeId ?? null, industry: p.industry ?? null, path: pathOf(p) })) };
  mkdirSync(dirname(MANIFEST), { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(m, null, 1) + "\n");
}
export function readManifest() {
  try { const m = JSON.parse(readFileSync(MANIFEST, "utf8")); return Array.isArray(m.posts) ? m.posts.map((p) => ({ ...p, lines: [p.line1] })) : []; } catch { return []; }
}

// ── 게시 상태 전환(push 성공 뒤에만 · weekly-refresh.mjs 가 --commit-status 로 부른다) ──
async function commitStatus(commit) {
  const wait = readManifest().filter((p) => p.status === "approved" && p.id);
  if (!wait.length) { console.log("게시로 바꿀 승인 글 없음"); return; }
  if (!commit) { for (const p of wait) console.log(`[dry] 게시로 바꿀 글 · ${p.slug} · ${p.title}`); console.log("DB는 바꾸지 않았어요(--commit-status 로만 바꿈)"); return; }
  const { dbEnv } = await import("./landing-db.mjs");
  const e = dbEnv();
  const H = { ...e.H, "Content-Type": "application/json", Prefer: "return=representation" };
  for (const p of wait) {
    const r = await fetch(`${e.U}/rest/v1/talkb_posts?id=eq.${p.id}&status=eq.approved&select=id`, { method: "PATCH", headers: H, body: JSON.stringify({ status: "published", updated_at: new Date().toISOString() }) });
    const j = await r.json();
    if (!r.ok) { console.error(`상태 전환 실패 · ${p.slug} · ${JSON.stringify(j).slice(0, 200)}`); continue; }
    if (!Array.isArray(j) || !j.length) { console.log(`건너뜀 · ${p.slug} · 이미 승인 상태가 아님`); continue; }
    await fetch(`${e.U}/rest/v1/talkb_posts?id=eq.${p.id}&published_at=is.null`, { method: "PATCH", headers: H, body: JSON.stringify({ published_at: p.datePublished }) });
    const ev = await fetch(`${e.U}/rest/v1/talkb_post_events`, { method: "POST", headers: H, body: JSON.stringify({ post_id: p.id, action: "publish", actor: "landing-build", note: p.path ? `${SITE}${p.path}` : urlOf(p.slug) }) });
    console.log(`게시로 바꿈 · ${p.slug}${ev.ok ? "" : " · 기록 실패"}`);
  }
}

// 홈 후기 · <!--reviews:start-->…<!--reviews:end--> 자리를 talkb_testimonials(show_on_home · sort 순)로 바꾼다
//   매장 연결(store_id)이 있고 실명 동의가 없거나 철회됐으면(파트너 매장 포함) 이름 · 사람 표기 · 매장 사진을 가린다(동네 + 업종 · 모르면 "사장님 후기")
//   store_id 없는 예전 후기는 템플릿의 같은 후기(사진 · 원문이 같은 것)를 줄바꿈까지 그대로 쓴다(이미 게시돼 있던 것)
const escH = esc;
const plainQuote = (s) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/[“”]/g, "").replace(/\s+/g, " ").trim();
export function fillReviews(text, db, warn = console.warn) {
  const m = /<!--reviews:start[^>]*-->\n([\s\S]*?)\n<!--reviews:end-->/.exec(text);
  if (!m) throw new Error("홈 템플릿에 후기 자리(reviews:start)가 없음");
  const tplFigs = m[1].match(/<figure class="rs"[\s\S]*?<\/figure>/g) ?? [];
  let figs = null;
  if (db) {
    const rows = [];
    for (const t of db.testimonials) {
      const st = t.store_id ? db.stores.find((s) => s.id === t.store_id) : null;
      const masked = !!t.store_id && !nameAllowed(t.store_id, db.stores, db.consents);
      if (masked) {
        const names = [st?.name, t.store_name].filter((n) => n && n.replace(/\s+/g, "").length >= 3);
        if (names.some((n) => t.quote.includes(n))) { warn(`홈 후기 뺌 · 실명 동의 없는 매장 이름이 원문에 있음 · ${t.store_name}`); continue; }
        const where = [st?.region_dong, st?.category_main].filter(Boolean).join(" ");
        rows.push({ t, caption: where ? `${where} 사장님` : "사장님 후기", alt: null });
      } else {
        rows.push({ t, caption: t.person_label ? `${t.store_name} · ${t.person_label}` : t.store_name, alt: t.store_name });
      }
    }
    if (rows.length) {
      figs = rows.map(({ t, caption, alt }) => {
        if (!t.store_id) {
          const same = tplFigs.find((f) => f.includes(`src="${t.photo_path}"`) && plainQuote(/<blockquote>([\s\S]*?)<\/blockquote>/.exec(f)?.[1]) === plainQuote(t.quote) && plainQuote(/<figcaption>([\s\S]*?)<\/figcaption>/.exec(f)?.[1]) === plainQuote(caption));
          if (same) return same;
        }
        const img = alt && t.photo_path ? `<img class="rv-img" src="${escH(t.photo_path)}" alt="${escH(alt)} 매장 사진" width="640" height="400" loading="lazy" decoding="async">` : "";
        const q = escH(t.quote).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('<br class="pc-br"> ');
        return `<figure class="rs${img ? "" : " rs-noimg"}" id="rs0" role="group" aria-roledescription="후기" aria-label="1 / 1">${img}<div><blockquote>“${q}”</blockquote><figcaption>${escH(caption)}</figcaption></div></figure>`;
      });
    } else warn("경고 · 홈에 보일 후기가 DB에 없음(템플릿 후기 사용)");
  }
  if (!figs) figs = tplFigs;
  const n = figs.length;
  figs = figs.map((f, i) => f.replace(/ id="rs\d+"/, ` id="rs${i}"`).replace(/aria-label="\d+ \/ \d+"/, `aria-label="${i + 1} / ${n}"`));
  return { count: n, text: text.slice(0, m.index) + figs.join("\n") + text.slice(m.index + m[0].length) };
}

// 홈 사례 카드 → 후기 글 · 카드 매장 이름(<b>이름</b>)이 후기 글 매장과 같으면 카드 아래 "이 가게 이야기 보기 →"(PLAN-talkb-case-posts §2-7-1)
//   카드는 버튼(누르면 답 원문)이라 링크를 안에 못 넣는다 → 카드와 링크를 .cs-w 로 묶는다(롤링 스크립트는 .cs offsetLeft 만 봄)
const CS_LINK_CSS = ".cs-w{display:flex;flex-direction:column;gap:8px;flex:none}.cs-story{padding:0 6px;font-size:14px;font-weight:800;color:var(--deep);text-decoration:underline;text-underline-offset:3px}";
export function linkHomeCases(text, posts, stores, warn = console.warn) {
  let out = text, n = 0;
  for (const p of posts) {
    if (p.kind !== "case" || !p.storeId) continue;
    const st = (stores ?? []).find((s) => s.id === p.storeId);
    const name = String(st?.name ?? "").trim();
    if (!name) continue;
    const re = new RegExp(`<button type="button" class="cs"[^>]*>(?:(?!</button>)[\\s\\S])*?<b>${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</b>[\\s\\S]*?</button>`);
    const m = re.exec(out);
    if (!m) continue;
    out = out.slice(0, m.index) + `<div class="cs-w">${m[0]}<a class="cs-story" href="${pathOf(p)}" data-pos="case-card">이 가게 이야기 보기 →</a></div>` + out.slice(m.index + m[0].length);
    n++;
  }
  if (n) out = out.replace("</style>", `${CS_LINK_CSS}\n</style>`);
  else if (posts.some((p) => p.kind === "case")) warn("홈 사례 카드에 이어 붙일 후기 글 카드를 못 찾음(카드 매장 이름이 달라서)");
  return out;
}

// ── 시험용 가짜 글(--fixture) · 메모리에서만 ──
function fixtureRows() {
  const now = "2026-10-20T01:00:00.000Z";
  const fxMonths = (vals) => vals.map((r, i) => { const d = new Date(Date.UTC(2025, 9 + i, 1)); return { p: d.toISOString().slice(0, 7), r }; });
  const base = { checks: { blockers: [] }, status: "approved", approved_at: now, published_at: null, content_updated_at: now, cover_path: null, cover_alt: null, store_id: null };
  return {
    rows: [
      { ...base, id: "00000000-0000-0000-0000-000000000001", kind: "guide", vertical: "restaurant", slug: "naver-ai-tab-restaurant-info",
        title: "네이버 AI탭에 가게가 나오려면, 식당이 먼저 채울 정보 10가지",
        summary: "네이버 AI탭은 플레이스에 적힌 정보로 가게를 고르기 때문에 빈칸부터 채워야 해요.\n영업시간·주차·메뉴 가격·단체석처럼 손님이 묻는 정보를 먼저 적어요.\n채운 뒤에는 같은 질문을 다시 물어 답이 바뀌는지 확인해요.",
        body_md: "## 네이버 AI탭은 무엇을 보고 가게를 고르나요\n\n손님이 \"주차되는 고깃집\"처럼 물으면 AI탭은 **플레이스 정보와 리뷰**에서 근거를 찾아요.\n\n## 먼저 채울 정보 10가지\n\n1. 영업시간과 휴무일\n2. 주차 가능 여부와 대수\n3. 대표 메뉴 가격\n4. 단체석·룸\n5. 예약 방법\n\n| 정보 | 손님 질문 예 |\n|---|---|\n| 주차 | 주차되는 식당 알려줘 |\n| 룸 | 회식하기 좋은 룸 있는 곳 |\n\n> 토크비 측정은 ChatGPT 기준이라 AI탭 노출을 약속하지 않아요.\n\n자세한 요금은 [요금제](/pricing/)에서 볼 수 있어요.",
        faq: [{ q: "AI탭에 꼭 나오게 해 주나요?", a: "아니요. 토크비는 ChatGPT 추천을 매주 확인하고 가게 정보를 정리해 드려요. AI탭 노출은 약속하지 않아요." }, { q: "정보를 채우면 바로 바뀌나요?", a: "반영까지 보통 1~3주가 걸려요. 같은 질문을 다시 물어 확인해요." }],
        // 그래프 시험용 가짜 숫자(실제 조회값 아님)
        target_keywords: [
          { kw: "네이버 AI탭", monthly: 6070, checked_at: now, trend: { change: null, months: fxMonths([0, 0, 0, 0, 0, 0, 18, 64, 100, 82, 61, 52]) } },
          { kw: "플레이스 광고", monthly: 4560, checked_at: now, trend: { change: 1.24, months: fxMonths([30, 31, 29, 33, 32, 34, 35, 36, 38, 37, 39, 40]) } },
          { kw: "당근 광고", monthly: 2850, checked_at: now, trend: { change: 1.25, months: fxMonths([20, 21, 22, 21, 23, 24, 24, 25, 26, 25, 26, 27]) } },
        ] },
      { ...base, id: "00000000-0000-0000-0000-000000000002", kind: "data", vertical: "cafe", slug: "chatgpt-cafe-reasons-2026-09",
        title: "ChatGPT가 카페를 추천할 때 든 이유 순위 (2026년 9월 답 1,240건)",
        summary: "2026년 9월 ChatGPT 답 1,240건에서 카페 추천 이유를 세어 보니 분위기와 좌석이 가장 많았어요.\n주차·디저트 메뉴가 그다음이었고 가격은 적게 나왔어요.\n가게 정보에 좌석 수와 분위기를 구체적으로 적은 카페가 더 자주 나왔어요.",
        body_md: "## 집계 방법\n\n2026년 9월 1일부터 30일까지 카페 질문 답 1,240건을 셌어요.\n\n| 순위 | 이유 | 건수 |\n|---|---|---|\n| 1 | 분위기·인테리어 | 412건 |\n| 2 | 좌석·공간 | 318건 |\n| 3 | 주차 | 201건 |\n| 4 | 디저트 메뉴 | 187건 |\n\n## 읽는 법\n\n- 분위기는 사진보다 **글로 적힌 설명**이 인용됐어요.\n- 가격 이야기는 적었어요.",
        faq: [{ q: "어떤 질문으로 집계했나요?", a: "매장 이름을 빼고 손님처럼 묻는 카페 질문으로 집계했어요." }, { q: "매장 이름도 볼 수 있나요?", a: "집계 숫자만 공개하고 매장 이름은 쓰지 않아요." }, { q: "다음 집계는 언제인가요?", a: "매달 한 번 같은 방법으로 다시 세어요." }] },
      { ...base, id: "00000000-0000-0000-0000-000000000003", kind: "case", vertical: "restaurant", slug: "case-suwon-dakbokkeumtang", store_id: "fx-store-1",
        title: "인계동 닭볶음탕 AI 검색 노출 사례, 추천률 46%에서 63%로",
        summary: "{{매장}}의 ChatGPT 추천률은 {{n.start}}%에서 {{n.now}}%로 바뀌었습니다.\n{{period.weeks}}주 동안 같은 질문을 매주 물어 답 {{n.responses}}건을 셌습니다.\n가게 정보 {{work.infoFields}}개 항목을 정리했습니다.",
        body_md: "## 시작할 때\n\n\"수원 닭볶음탕 추천해줘\" 질문에서 처음엔 안 나왔습니다. 닭○○○ 같은 다른 가게가 먼저 나왔습니다.\n\n## 한 일\n\n가게 정보 {{work.infoFields}}개 항목을 정리했습니다. AI가 읽는 가게 소개 자료도 {{work.contentCount}}편 냈습니다.\n\n## 결과\n\n{{period.weeks}}주 동안 추천률이 {{n.start}}%에서 {{n.now}}%로 바뀌었습니다.\n\n{{결과 그림}}\n\n## 사장님 말\n\n> 요즘은 지피티 보고 왔다는 손님이 종종 있어요",
        faq: [{ q: "어떤 질문으로 쟀나요?", a: "{{매장}}의 손님이 물을 만한 질문을 매주 물었어요." }, { q: "다른 가게도 이렇게 오르나요?", a: "가게마다 달라요. 무료 리포트로 먼저 확인해 보세요." }],
        // 시험용 가짜 숫자(실측 아님)
        data_snapshot: { caseId: "fx-case-1", frozenAt: now, engine: "ChatGPT", period: { from: "2026-07-06", to: "2026-10-18", weeks: 15 }, n: { start: 46, now: 63, responses: 1240 },
          trend: [40, 44, 52, 48, 50, 55, 58, 54, 60, 62, 61, 64, 63, 66, 63].map((pct, i) => ({ week: new Date(Date.UTC(2026, 6, 6 + i * 7)).toISOString().slice(0, 10), pct })),
          questions: [{ q: "수원 닭볶음탕 추천해줘", startRank: 0, nowRank: 1 }, { q: "인계동 회식 장소 추천해줘", startRank: 4, nowRank: 2 }, { q: "도시농원 수원인계본점 주차 돼?", startRank: null, nowRank: 1 }],
          before: { q: "수원 닭볶음탕 추천해줘", rival: "닭○○○" },
          captures: [{ rid: 1, question: "수원 닭볶음탕 추천해줘", rank: 1, askedAt: "2026-10-12T03:00:00Z", masked: "case-posts/fx/1-masked.png", real: null }],
          work: { infoFields: 18, contentCount: 12, labels: ["대표 메뉴"] }, testimonialId: null, maskedName: "인계동 ○○ 닭볶음탕", rivalNames: [], industry: "chicken" } },
      // 막힘 확인용(렌더되면 안 됨) · 실명 동의 없는 매장 이름이 본문에 있음
      { ...base, id: "00000000-0000-0000-0000-000000000004", kind: "case", vertical: "restaurant", slug: "case-should-skip", store_id: "fx-store-1",
        title: "실명 동의 없는 후기 글이 걸러지는지 보는 시험 글",
        summary: "한 줄\n두 줄\n세 줄", body_md: "도시농원 수원인계본점 이야기예요.", faq: [{ q: "a", a: "b" }, { q: "c", a: "d" }] },
      // 막힘 확인용(렌더되면 안 됨) · AI 초안 자리표시가 남아 있음
      { ...base, id: "00000000-0000-0000-0000-000000000005", kind: "guide", vertical: "all", slug: "needs-number-should-skip",
        title: "숫자 확인 자리표시가 남은 글이 걸러지는지 보는 시험 글",
        summary: "한 줄\n두 줄\n세 줄", body_md: "플레이스 광고는 월 [숫자 확인 필요]회 검색돼요.", faq: [{ q: "a", a: "b" }, { q: "c", a: "d" }] },
    ],
    stores: [{ id: "fx-store-1", name: "도시농원 수원인계본점", aliases: [], region_dong: "인계동", category_main: "닭볶음탕", partner_id: null }],
    consents: [],
    partnerNames: [],
    now: new Date(now),
  };
}

// ── CLI ──
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  if (args.includes("--fixture")) {
    const oi = args.indexOf("--out");
    const out = oi >= 0 ? args[oi + 1] : null;
    if (!out) { console.error("--fixture 는 --out <폴더> 가 필요해요(저장소 밖 임시 폴더)"); process.exit(1); }
    const fx = fixtureRows();
    // 캡처 시험용 그림(실제 답 캡처 대신 홈 사례 이미지 한 장)
    const posts = buildGuide({ outRoot: out, ...fx, assets: new Map([["case-posts/fx/1-masked.png", readFileSync(join(ROOT, "images", "cases", "01.jpg"))]]) });
    writeFileSync(join(out, "sitemap.preview.xml"), applySitemap(readFileSync(join(ROOT, "sitemap.xml"), "utf8"), posts));
    writeFileSync(join(out, "llms.preview.txt"), llmsSection(posts));
    // 홈 후기 시험 · 지금 홈(index.html)의 후기 자리만 가짜 후기로 바꿔 <out>/index.html 로(예전 5개 + 동의 없는 매장 1 + 동의한 매장 1)
    const legacy = [
      ["탐라담 영종도점", "백지혜 사장님", "지피티에게 저희 동네 고기집이라던가 맛집을 물어보면 항상 다른 경쟁업체만 얘기했었는데, 토크비 이용 후에 지피티에서 추천받고 연락 하셨다고 12명 예약 하시는 분도 생기고 전화 문의도 많이 늘었어요! 종종 지피티 추천 받았다고 얘기해주시는분도 있어서 너무 기분좋아요ㅎㅎ", "/images/reviews/tamladam.jpg"],
      ["인생뼈다귀 본점", "이현민 사장님", "답변률도 좋아지고 바뀌는 시대에 맞게 발빠르게 준비할 수 있는 좋은 시스템인거 같아요 !! 발빨라진느낌이라고 해야할까요?!! 앞으로도 기대가 됩니다 !! ㅎㅎㅎ", "/images/reviews/insaeng.jpg"],
      ["일산게장집", null, "ChatGpt를 활용한 마케팅도 기본적으로 수반되어야 한다 생각됩니다. 맛있는 음식을 만들기만 잘해서는 성공이 어려운 현재의 시대! 토크B가 많은 도움이 되고있습니다^^", "/images/reviews/ilsan-gejang.jpg"],
      ["부대찌개대사관 인하대역점", null, "ChatGPT에서 저희 매장이 두번째로 추천되는 걸 확인했어요. 네이버로 두번째 추천될려면 엄청난 비용이 드는데~~ 토크비 서비스는 저렴한 금액으로 매장 홍보를 가능하게 해 주네요. ChatGPT 검색이 더 활성화 되면 고객 유입이 더 늘어날 것으로 기대됩니다.", "/images/reviews/budae-inha.jpg"],
      ["부대찌개대사관 마곡직영점", "전선용 대표", "점차 답변률이 올라가는거 같아 기대가 큽니다ㅎㅎ", "/images/reviews/budae-magok.jpg"],
    ].map(([store_name, person_label, quote, photo_path]) => ({ store_id: null, store_name, person_label, quote, photo_path }));
    const fdb = {
      testimonials: [...legacy,
        { store_id: "fx-store-1", store_name: "도시농원 수원인계본점", person_label: "김가상 사장님", quote: "요즘은 지피티 보고 왔다는 손님이 종종 있어요", photo_path: "/images/reviews/tamladam.jpg" },
        { store_id: "fx-store-2", store_name: "가상카페 본점", person_label: "이가상 사장님", quote: "주말 손님이 늘었어요\n다음 달도 기대돼요", photo_path: "/images/reviews/insaeng.jpg" }],
      stores: [...fx.stores, { id: "fx-store-2", name: "가상카페 본점", aliases: [], region_dong: "행궁동", category_main: "카페", partner_id: null }],
      consents: [{ store_id: "fx-store-2", consented: true, revoked_at: null }],
    };
    const home = readFileSync(join(ROOT, "index.html"), "utf8");
    const a = '<div class="rs-track" id="rsTrack">\n', b = '\n</div></div>\n<div class="wrap"><div class="rs-nav">';
    const i = home.indexOf(a), k = home.indexOf(b);
    if (i < 0 || k < 0) throw new Error("index.html 후기 자리를 못 찾음");
    const tplLike = home.slice(0, i + a.length) + "<!--reviews:start-->\n" + home.slice(i + a.length, k) + "\n<!--reviews:end-->" + home.slice(k);
    const r = fillReviews(tplLike, fdb);
    writeFileSync(join(out, "index.html"), r.text.replace(/(id="rsCount">1 \/ )\d+/, `$1${r.count}`));
    console.log("홈 후기 시험", r.count, "개 · <out>/index.html");
    console.log("fixture 렌더 끝 ·", out);
  } else {
    await commitStatus(args.includes("--commit-status"));
  }
}
