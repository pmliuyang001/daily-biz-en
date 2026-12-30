const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const MEM_KEY = "biz_en_mem_v1";
const POOL_KEY = "biz_en_pool_v1";
const INTERVALS = [1, 1, 2, 4, 7, 15, 30];

let article = null;
let dict = {};
let forms = {};
let wordIndex = {};
let drillState = [];
let mem = loadJSON(MEM_KEY, {});
let pool = loadJSON(POOL_KEY, {});
let quiz = null;
let showKnownGloss = false;
let vocabFilter = "all";
let vocabQuery = "";

const TOKEN_RE = /[A-Za-z]+(?:['\u2019-][A-Za-z]+)*|\d+(?:[.,]\d+)*%?|[^\sA-Za-z\d]+/g;

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
}
function saveJSON(key, obj) { localStorage.setItem(key, JSON.stringify(obj)); }

function todayStr() { return dateStr(new Date()); }
function dateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return dateStr(d); }

function tokenize(text) { return text.match(TOKEN_RE) || []; }
function normalizeWord(w) { return w.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, ""); }
function canon(w) {
  const k = normalizeWord(w);
  if (!k) return "";
  const base = forms[k];
  return base && dict[base] ? base : k;
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 1600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制");
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast("已复制");
  }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function lookup(word) {
  const key = normalizeWord(word);
  if (!key) return null;
  const ck = canon(key);
  const ai = wordIndex[ck];
  const local = dict[key] || dict[ck] || {};
  const stored = pool[ck] || {};
  if (ai) return { ...local, ...stored, ...ai, word: ai.word || key, hasAi: true };
  if (local.z || stored.z) return { ...local, ...stored, word: ck, hasAi: false };
  return null;
}

function buildWordIndex() {
  wordIndex = {};
  const add = (w) => {
    if (!w || !w.word) return;
    const key = canon(w.word);
    if (!key) return;
    wordIndex[key] = { ...wordIndex[key], ...w };
  };
  (article.vocab || []).forEach(add);
  (article.sentences || []).forEach((s) => (s.words || []).forEach(add));
}

function isRare(key) {
  const d = dict[key];
  return !!(d && d.f >= 3500);
}

function articleWords() {
  const seen = new Set();
  const out = [];
  for (const s of (article.sentences || [])) {
    for (const t of tokenize(s.en)) {
      const raw = normalizeWord(t);
      if (!raw || /^\d+$/.test(raw)) continue;
      const k = canon(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

function syncPool() {
  const order = articleWords();
  order.forEach((k) => {
    const ai = wordIndex[k] || {};
    const local = dict[k] || {};
    const z = ai.context_zh || ai.base_zh || local.z || "";
    if (!z && !pool[k]) return;
    const prev = pool[k] || {};
    pool[k] = {
      word: k,
      p: prev.p || ai.phonetic || local.p || "",
      z: prev.z || z,
      base: prev.base || ai.base_zh || local.z || "",
      phrase: prev.phrase || ai.phrase || "",
      usage: prev.usage || ai.usage || "",
      core: !!(prev.core || ai.word),
      f: local.f || prev.f || 999999,
      date: article.date || prev.date || ""
    };
  });
  saveJSON(POOL_KEY, pool);
}

function getMem(w) { return mem[w] || { s: 0, box: 0, next: "", tag: "" }; }
function setMem(w, m) { mem[w] = m; saveJSON(MEM_KEY, mem); }
function statusOf(w) {
  const k = canon(w);
  const m = getMem(k);
  return (m.tag === "known" || m.s >= 3) ? "known" : "new";
}
function tagLabel(st) {
  return st === "known" ? '<span class="tag known">已记住</span>' : '<span class="tag new">未记住</span>';
}
function markWord(w, mode) {
  const k = canon(w);
  const m = { ...getMem(k) };
  if (mode === "known") {
    m.tag = "known"; m.s = Math.max(3, m.s || 0); m.box = Math.max(5, m.box || 0); m.next = addDays(30);
  } else {
    m.tag = ""; m.s = 0; m.box = 0; m.next = todayStr();
  }
  setMem(k, m);
  renderArticle();
  renderVocab();
  renderMemorySummary();
  if (quiz && canon(quiz.word) === k) renderMemory();
}

function renderSentenceText(en, idx) {
  const toks = tokenize(en);
  let html = "";
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const key = normalizeWord(t);
    if (!key) {
      html += esc(t) + (i < toks.length - 1 && !/^[\s.,!?;:)\]"\u2019\u3002\uff0c\uff01\uff1f]/.test(toks[i + 1]) ? " " : "");
      continue;
    }
    const focus = !!wordIndex[canon(key)] || isRare(key);
    html += `<span class="w${focus ? " focus" : ""}" data-s="${idx}" data-w="${esc(key)}" data-i="${i}">${esc(t)}</span>`;
    const next = toks[i + 1] || "";
    const noSpaceBefore = /^[.,!?;:)\]}"\u2019%]/.test(next);
    if (i < toks.length - 1 && !noSpaceBefore) html += " ";
  }
  return html;
}

function glossItems(s) {
  const seen = new Set();
  const items = [];
  for (const t of tokenize(s.en)) {
    const raw = normalizeWord(t);
    if (!raw || /^\d+$/.test(raw)) continue;
    const k = canon(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (!showKnownGloss && statusOf(k) === "known") continue;
    const ai = wordIndex[k] || {};
    const local = dict[k] || {};
    const stored = pool[k] || {};
    const zh = ai.context_zh || ai.base_zh || stored.z || local.z || "";
    if (!zh) continue;
    const phonetic = ai.phonetic || local.p || stored.p || "";
    items.push(`<span class="gloss-item${ai.word ? " core" : ""}"><b>${esc(raw)}</b> ${phonetic ? `<em>${esc(phonetic)}</em>` : ""}${esc(zh)}</span>`);
  }
  return items;
}

function renderArticle() {
  $("#article-title").textContent = article.title || "无标题";
  $("#article-sub").textContent = [article.source, article.date, article.word_count ? `${article.word_count} 词` : ""].filter(Boolean).join(" · ");
  $("#meta-line").textContent = `${article.date || ""} · ${article.source || ""}`;
  const link = $("#link-origin");
  if (article.url) link.href = article.url;
  else link.style.display = "none";

  const box = $("#sentences");
  box.innerHTML = (article.sentences || []).map((s, i) => {
    const phrases = (s.phrases || []).map((p) =>
      `<div class="phrase-line"><b>${esc(p.en)}</b> ${esc(p.zh || "")}${p.usage ? " · " + esc(p.usage) : ""}</div>`
    ).join("");
    const gloss = glossItems(s);
    return `<article class="sentence">
      <div class="sentence-top">
        <span class="sentence-idx">${String(i + 1).padStart(2, "0")}</span>
        <div>
          <button class="pill small copy-en" data-i="${i}">复制英文</button>
          <button class="pill small copy-zh" data-i="${i}">复制中文</button>
        </div>
      </div>
      <div class="sentence-en">${renderSentenceText(s.en, i)}</div>
      <div class="sentence-zh">${esc(s.zh)}</div>
      ${gloss.length ? `<div class="gloss"><div class="gloss-head">本句词汇</div><div class="gloss-items">${gloss.join("")}</div></div>` : ""}
      ${phrases ? `<div class="sentence-phrases">${phrases}</div>` : ""}
    </article>`;
  }).join("");
}

function cardText(v, displayWord) {
  const local = dict[normalizeWord(v.word || displayWord)] || {};
  return [
    `${v.word || displayWord}  ${v.phonetic || local.p || ""}`.trim(),
    v.pos ? `${v.pos} ${v.context_zh || ""}`.trim() : (v.context_zh || ""),
    (v.base_zh || local.z) ? `词典：${v.base_zh || local.z}` : "",
    v.phrase || "",
    v.usage ? `用法：${v.usage}` : ""
  ].filter(Boolean).join("\n");
}

function renderVocab() {
  const all = articleWords().map((k) => pool[k]).filter(Boolean);
  const known = all.filter((v) => statusOf(v.word) === "known").length;
  const unknown = all.length - known;
  $("#vocab-stats").innerHTML = `本文单词 <b>${all.length}</b> · 未记住 <b>${unknown}</b> · 已记住 <b>${known}</b> · 累计词库 <b>${Object.keys(pool).length}</b>`;

  const q = vocabQuery.trim().toLowerCase();
  const shown = all.filter((v) => {
    if (vocabFilter !== "all" && statusOf(v.word) !== vocabFilter) return false;
    if (q && !v.word.includes(q) && !(v.z || "").toLowerCase().includes(q) && !(v.base || "").toLowerCase().includes(q)) return false;
    return true;
  });

  $("#vocab-list").innerHTML = shown.length ? shown.map((v) => {
    const st = statusOf(v.word);
    return `<div class="vocab-card">
      <div class="vocab-row">
        <span class="vocab-word${v.core ? " core" : ""}">${esc(v.word)}</span>
        <span class="vocab-phonetic">${esc(v.p)}</span>
      </div>
      <div class="vocab-ctx">${esc(v.z)} ${tagLabel(st)}</div>
      ${v.base && v.base !== v.z ? `<div class="vocab-base">词典：${esc(v.base)}</div>` : ""}
      ${v.phrase ? `<div class="vocab-phrase">${esc(v.phrase + (v.usage ? " · " + v.usage : ""))}</div>` : ""}
      <div class="vocab-actions">
        <button class="pill small mark-known" data-w="${esc(v.word)}">记住</button>
        <button class="pill small mark-new" data-w="${esc(v.word)}">未记住</button>
        <button class="pill small copy-vocab" data-w="${esc(v.word)}">复制</button>
      </div>
    </div>`;
  }).join("") : `<div class="section-hint">没有符合条件的词。</div>`;
}

function openCard(displayWord, extra) {
  const v = lookup(displayWord) || {};
  const local = dict[normalizeWord(displayWord)] || {};
  const merged = { ...v, ...extra, word: v.word || displayWord };
  const phonetic = merged.phonetic || local.p || "";
  const st = statusOf(displayWord);
  $("#sheet-word").innerHTML = `${esc(merged.word)} ${tagLabel(st)}`;
  $("#sheet-body").innerHTML = `
    ${phonetic ? `<div class="sheet-row"><div class="sheet-label">音标</div><div class="sheet-val sheet-phonetic">${esc(phonetic)}</div></div>` : ""}
    ${merged.context_zh ? `<div class="sheet-row"><div class="sheet-label">本文意思</div><div class="sheet-val">${esc((merged.pos ? merged.pos + " " : "") + merged.context_zh)}</div></div>` : ""}
    ${(merged.base_zh || (!merged.context_zh && local.z)) ? `<div class="sheet-row"><div class="sheet-label">${merged.context_zh ? "常用义" : "释义"}</div><div class="sheet-val">${esc(merged.base_zh || local.z)}</div></div>` : ""}
    ${merged.phrase ? `<div class="sheet-row"><div class="sheet-label">常用短语 / 用法</div><div class="sheet-val sheet-phrase">${esc(merged.phrase + (merged.usage ? " · " + merged.usage : ""))}</div></div>` : ""}
    ${merged.example ? `<div class="sheet-row"><div class="sheet-label">例句</div><div class="sheet-val">${esc(merged.example)}</div></div>` : ""}
    <div class="sheet-actions-row">
      <button class="pill small mark-known" data-w="${esc(displayWord)}">记住</button>
      <button class="pill small mark-new" data-w="${esc(displayWord)}">未记住</button>
    </div>
  `;
  $("#btn-copy-card").onclick = () => copyText(cardText(merged, displayWord));
  $("#sheet-mask").hidden = false;
  $("#sheet").scrollTop = 0;
}

function closeCard() { $("#sheet-mask").hidden = true; }

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  if (a.length > 1 && a.every((x, i) => x === arr[i])) return shuffle(arr);
  return a;
}

function dueWords() {
  const today = todayStr();
  return Object.keys(pool).filter((w) => {
    if (statusOf(w) === "known") return false;
    const m = getMem(w);
    return !m.next || m.next <= today;
  }).sort((a, b) => {
    const fa = pool[a].f || 999999;
    const fb = pool[b].f || 999999;
    return fb - fa || a.localeCompare(b);
  });
}

function renderMemorySummary() {
  const all = Object.keys(pool);
  const known = all.filter((w) => statusOf(w) === "known").length;
  const due = dueWords().length;
  $("#memory-summary").innerHTML = `<div class="row">
    <span>词库 <b>${all.length}</b></span>
    <span>已记住 <b>${known}</b></span>
    <span>未记住 <b>${all.length - known}</b></span>
    <span>今日待复习 <b>${due}</b></span>
  </div>`;
}

function newQuiz(forceAll = false) {
  let list = dueWords();
  if (!list.length && forceAll) list = Object.keys(pool).filter((w) => statusOf(w) !== "known");
  if (!list.length) { quiz = null; renderMemory(); return; }
  const w = list[Math.floor(Math.random() * Math.min(list.length, 8))];
  const correct = pool[w].z || pool[w].base || w;
  const others = shuffle(Object.keys(pool).filter((x) => {
    const z = pool[x].z || pool[x].base;
    return x !== w && z && z !== correct;
  })).slice(0, 3).map((x) => pool[x].z || pool[x].base);
  quiz = { word: w, options: shuffle([correct, ...others]), correct, answered: false, chosen: null };
  renderMemory();
}

function answerQuiz(opt) {
  if (!quiz || quiz.answered) return;
  quiz.answered = true;
  quiz.chosen = opt;
  const ok = opt === quiz.correct;
  const m = { ...getMem(quiz.word) };
  if (ok) {
    m.s = (m.s || 0) + 1;
    m.box = Math.min((m.box || 0) + 1, INTERVALS.length - 1);
    m.next = addDays(INTERVALS[m.box]);
    if (m.s >= 3) m.tag = "known";
  } else {
    m.s = 0; m.box = 0; m.next = todayStr(); m.tag = "";
  }
  setMem(quiz.word, m);
  renderMemory();
  renderArticle();
  renderVocab();
  renderMemorySummary();
}

function renderMemory() {
  renderMemorySummary();
  const area = $("#memory-area");
  if (!Object.keys(pool).length) {
    area.innerHTML = `<div class="mem-empty">词池还是空的，先去读一篇文章。</div>`;
    return;
  }
  if (!quiz) {
    const due = dueWords().length;
    const left = Object.keys(pool).filter((w) => statusOf(w) !== "known").length;
    const title = due ? `今日还有 ${due} 个词待复习。` : "今日复习已完成。";
    area.innerHTML = `<div class="mem-empty">
      ${title}${!due && left ? `其余 ${left} 个词未到复习时间，也可以提前练。` : ""}${!due && !left ? "词库里的词都记住了。" : ""}
      <div class="mem-buttons"><button class="primary" id="btn-mem-all">${due ? "开始复习" : "再练一轮"}</button></div>
    </div>`;
    $("#btn-mem-all").onclick = () => newQuiz(due === 0);
    return;
  }
  const p = pool[quiz.word];
  const m = getMem(quiz.word);
  const opts = quiz.options.map((o) => {
    let cls = "";
    if (quiz.answered) {
      if (o === quiz.correct) cls = " correct";
      else if (o === quiz.chosen) cls = " wrong";
    }
    return `<button class="mem-opt${cls}" data-opt="${esc(o)}" ${quiz.answered ? "disabled" : ""}>${esc(o)}</button>`;
  }).join("");
  const feedback = quiz.answered
    ? `<div class="mem-result ${quiz.chosen === quiz.correct ? "ok" : "bad"}">
        ${quiz.chosen === quiz.correct ? `答对。连续答对 ${m.s} / 3 次，下次复习 ${esc(m.next)}` : "答错了，已重置连续计数，今天会再出现。"}
      </div>
      <div class="mem-detail">
        <span class="w">${esc(quiz.word)}</span> ${esc(p.p || "")} · ${esc(p.z || "")}
        ${p.base && p.base !== p.z ? `<br>词典：${esc(p.base)}` : ""}
        ${p.phrase ? `<br>${esc(p.phrase)}` : ""}
      </div>
      <div class="mem-buttons">
        <button class="pill" id="btn-mem-copy">复制词条</button>
        <button class="primary" id="btn-mem-next">下一题 →</button>
      </div>`
    : "";
  area.innerHTML = `<div class="mem-card">
    <div class="mem-q">${esc(quiz.word)}</div>
    ${p.p ? `<div class="mem-phonetic">${esc(p.p)}</div>` : ""}
    <div class="mem-hint">选出正确的中文意思 · 连续答对 3 次标记为已记住</div>
    <div class="mem-options">${opts}</div>
    ${feedback}
  </div>`;
  if (quiz.answered) {
    $("#btn-mem-next").onclick = () => newQuiz(false);
    $("#btn-mem-copy").onclick = () => copyText(`${quiz.word} ${p.p || ""}\n${p.z || ""}${p.phrase ? "\n" + p.phrase : ""}`);
  }
}

function shuffleTokens(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  if (a.length > 1 && a.every((x, i) => x === arr[i])) return shuffleTokens(arr);
  return a;
}

function renderDrills() {
  const drills = article.drills || [];
  const area = $("#drill-area");
  if (!drills.length) { area.innerHTML = `<div class="section-hint">暂无练习</div>`; return; }
  drillState = drills.map((d) => ({
    answer: tokenize(d.en),
    pool: shuffleTokens(tokenize(d.en)),
    picked: [],
    en: d.en,
    zh: d.zh || (article.sentences[d.sentence_index] || {}).zh || "",
    status: ""
  }));
  area.innerHTML = drillState.map((st, i) => `
    <div class="drill-card" data-d="${i}">
      <div class="drill-head">
        <span class="drill-num">第 ${i + 1} / ${drillState.length} 句 · ${st.answer.length} 个词块</span>
        <button class="pill small copy-drill" data-d="${i}">复制原句</button>
      </div>
      <div class="drill-zh">${esc(st.zh)}</div>
      <div class="answer-box" data-role="answer"></div>
      <div class="token-pool" data-role="pool"></div>
      <div class="drill-buttons">
        <button class="pill" data-role="reset">重来</button>
        <button class="pill" data-role="hint">提示一词</button>
        <button class="primary" data-role="check">检查</button>
      </div>
      <div class="drill-feedback" data-role="feedback" hidden></div>
    </div>`).join("");
  drillState.forEach((_, i) => paintDrill(i));
}

function paintDrill(i) {
  const st = drillState[i];
  const card = $(`.drill-card[data-d="${i}"]`);
  const answer = card.querySelector('[data-role="answer"]');
  const pool = card.querySelector('[data-role="pool"]');
  const fb = card.querySelector('[data-role="feedback"]');

  answer.className = "answer-box" + (st.status ? " " + st.status : "");
  answer.innerHTML = st.picked.length
    ? st.picked.map((p) => {
        let cls = "";
        if (st.status === "bad") cls = p.ok ? " right" : " wrong";
        return `<button class="token${cls}" data-role="remove" data-seq="${p.seq}">${esc(p.text)}</button>`;
      }).join("")
    : `<span style="font-size:12px;color:var(--muted)">点下面的词，按顺序组成句子</span>`;

  const usedSeq = new Set(st.picked.map((p) => p.seq));
  pool.innerHTML = st.pool.map((t, seq) =>
    `<button class="token${usedSeq.has(seq) ? " used" : ""}" data-role="pick" data-seq="${seq}">${esc(t)}</button>`
  ).join("");

  if (st.status) {
    fb.hidden = false;
    fb.className = "drill-feedback " + st.status;
    if (st.status === "ok") {
      fb.textContent = "组合正确。";
    } else {
      const wrongAt = st.picked.map((p, k) => p.text === st.answer[k] ? null : k + 1).filter(Boolean);
      fb.innerHTML = `有 ${wrongAt.length} 处不对（第 ${wrongAt.join("、")} 个位置标红）。<div class="drill-correct"><span class="label">正确原句</span>${esc(st.en)}</div>`;
    }
  } else {
    fb.hidden = true;
    fb.innerHTML = "";
  }
}

function checkDrill(i) {
  const st = drillState[i];
  if (st.picked.length !== st.answer.length) { toast("还有词没选完"); return; }
  let ok = true;
  st.picked = st.picked.map((p, k) => {
    const good = p.text === st.answer[k];
    if (!good) ok = false;
    return { ...p, ok: good };
  });
  st.status = ok ? "ok" : "bad";
  paintDrill(i);
}
function resetDrill(i) { const st = drillState[i]; st.picked = []; st.status = ""; paintDrill(i); }
function hintDrill(i) {
  const st = drillState[i];
  const next = st.answer[st.picked.length];
  if (next === undefined) return;
  const seq = st.pool.findIndex((t, s) => t === next && !st.picked.some((p) => p.seq === s));
  if (seq < 0) return;
  st.picked.push({ text: next, seq, ok: true });
  st.status = "";
  paintDrill(i);
}

async function load(force = false) {
  try {
    const bust = force ? `?t=${Date.now()}` : "";
    const [aRes, dRes, fRes] = await Promise.all([
      fetch("data/article.json" + bust, { cache: "no-store" }),
      fetch("data/ecdict-lite.json", { cache: "force-cache" }),
      fetch("data/ecdict-forms.json", { cache: "force-cache" })
    ]);
    if (!aRes.ok) throw new Error("article.json " + aRes.status);
    article = await aRes.json();
    if (dRes.ok) dict = await dRes.json();
    if (fRes.ok) forms = await fRes.json();
    Object.keys(forms).forEach((frm) => {
      if (!dict[frm] && dict[forms[frm]]) dict[frm] = dict[forms[frm]];
    });
    (article.glossary || []).forEach((g) => {
      const k = normalizeWord(g.word);
      if (k && !dict[k]) dict[k] = { p: g.phonetic || "", z: g.zh, f: 999999 };
    });
    Object.keys(pool).forEach((k) => {
      if (!dict[k] && pool[k].z) dict[k] = { p: pool[k].p || "", z: pool[k].z, f: 999999 };
    });
    buildWordIndex();
    syncPool();
    renderArticle();
    renderVocab();
    renderDrills();
    newQuiz(false);
  } catch (e) {
    $("#sentences").innerHTML = `<div class="sentence">加载失败：${esc(e.message)}。请检查网络后点右上角刷新。</div>`;
  }
}

$$(".tab").forEach((btn) => btn.addEventListener("click", () => {
  $$(".tab").forEach((b) => b.classList.remove("active"));
  $$(".panel").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  $("#tab-" + btn.dataset.tab).classList.add("active");
  if (btn.dataset.tab === "memory" && !quiz && dueWords().length) newQuiz(false);
  window.scrollTo({ top: 0, behavior: "instant" });
}));

$("#btn-reload").onclick = () => load(true);
$("#btn-toggle-known").onclick = () => {
  showKnownGloss = !showKnownGloss;
  $("#btn-toggle-known").textContent = showKnownGloss ? "隐藏已记住的词" : "显示已记住的词";
  renderArticle();
};
$("#btn-to-drill").onclick = () => document.querySelector('.tab[data-tab="drill"]').click();
$("#btn-close-sheet").onclick = closeCard;
$("#sheet-mask").onclick = (e) => { if (e.target.id === "sheet-mask") closeCard(); };

$$(".filter-btn").forEach((btn) => btn.addEventListener("click", () => {
  $$(".filter-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  vocabFilter = btn.dataset.filter;
  renderVocab();
}));
$("#vocab-search").addEventListener("input", (e) => {
  vocabQuery = e.target.value;
  renderVocab();
});

$("#btn-copy-all").onclick = () => {
  const lines = [article.title || "", article.url || ""];
  (article.sentences || []).forEach((s) => lines.push("", s.en, s.zh));
  copyText(lines.join("\n"));
};

$("#sheet-body").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.classList.contains("mark-known")) return markWord(b.dataset.w, "known");
  if (b.classList.contains("mark-new")) return markWord(b.dataset.w, "new");
});

$("#sentences").addEventListener("click", (e) => {
  const copyEn = e.target.closest(".copy-en");
  if (copyEn) return copyText(article.sentences[+copyEn.dataset.i].en);
  const copyZh = e.target.closest(".copy-zh");
  if (copyZh) return copyText(article.sentences[+copyZh.dataset.i].zh);
  const w = e.target.closest(".w");
  if (w) {
    const s = article.sentences[+w.dataset.s];
    const ai = (s.words || []).find((x) => canon(x.word) === canon(w.dataset.w));
    openCard(ai ? ai.word : w.dataset.w, ai || {});
  }
});

$("#vocab-list").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.classList.contains("mark-known")) return markWord(b.dataset.w, "known");
  if (b.classList.contains("mark-new")) return markWord(b.dataset.w, "new");
  if (b.classList.contains("copy-vocab")) {
    const v = pool[canon(b.dataset.w)];
    if (!v) return;
    return copyText(`${v.word} ${v.p || ""}\n${v.z || ""}${v.phrase ? "\n" + v.phrase : ""}`);
  }
});

$("#memory-area").addEventListener("click", (e) => {
  const opt = e.target.closest(".mem-opt");
  if (opt) answerQuiz(opt.dataset.opt);
});

$("#drill-area").addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;
  const card = t.closest(".drill-card");
  const i = +card.dataset.d;
  const st = drillState[i];
  const role = t.dataset.role;
  if (role === "copy-drill") return copyText(st.en);
  if (role === "reset") return resetDrill(i);
  if (role === "hint") return hintDrill(i);
  if (role === "check") return checkDrill(i);
  if (role === "pick") {
    if (st.status) return;
    const seq = +t.dataset.seq;
    st.picked.push({ text: st.pool[seq], seq });
    paintDrill(i);
  }
  if (role === "remove") {
    if (st.status) return;
    const seq = +t.dataset.seq;
    st.picked = st.picked.filter((p) => p.seq !== seq);
    paintDrill(i);
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
load();
