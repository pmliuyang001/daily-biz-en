const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

let article = null;
let dict = {};
let wordIndex = {};
let drillState = [];

const TOKEN_RE = /[A-Za-z]+(?:['\u2019-][A-Za-z]+)*|\d+(?:[.,]\d+)*%?|[^\sA-Za-z\d]+/g;

function tokenize(text) {
  return text.match(TOKEN_RE) || [];
}

function normalizeWord(w) {
  return w.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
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
  const ai = wordIndex[key];
  const local = dict[key];
  if (ai && local) return { ...local, ...ai, word: ai.word || key, hasAi: true };
  if (ai) return { ...ai, word: ai.word || key, hasAi: true };
  if (local) return { ...local, word: key, hasAi: false };
  return null;
}

function buildWordIndex() {
  wordIndex = {};
  const add = (w) => {
    if (!w || !w.word) return;
    const key = normalizeWord(w.word);
    if (!key) return;
    wordIndex[key] = { ...wordIndex[key], ...w };
  };
  (article.vocab || []).forEach(add);
  (article.sentences || []).forEach((s) => (s.words || []).forEach(add));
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
    const known = !!wordIndex[key];
    html += `<span class="w${known ? " known" : ""}" data-s="${idx}" data-w="${esc(key)}" data-i="${i}">${esc(t)}</span>`;
    const next = toks[i + 1] || "";
    const noSpaceBefore = /^[.,!?;:)\]}"\u2019%]/.test(next);
    if (i < toks.length - 1 && !noSpaceBefore) html += " ";
  }
  return html;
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
      ${phrases ? `<div class="sentence-phrases">${phrases}</div>` : ""}
    </article>`;
  }).join("");
}

function renderVocab() {
  const list = article.vocab || [];
  $("#vocab-list").innerHTML = list.length ? list.map((v, i) => {
    const local = dict[normalizeWord(v.word)] || {};
    const phonetic = v.phonetic || local.p || "";
    const base = v.base_zh || local.z || "";
    return `<div class="vocab-card">
      <div class="vocab-row">
        <span class="vocab-word">${esc(v.word)}</span>
        <span class="vocab-phonetic">${esc(phonetic)}</span>
      </div>
      <div class="vocab-ctx"><span>${esc(v.pos || "")}</span> ${esc(v.context_zh || "")}</div>
      ${base ? `<div class="vocab-base">词典：${esc(base)}</div>` : ""}
      ${v.phrase ? `<div class="vocab-phrase">${esc(v.phrase)}</div>` : ""}
      <div class="vocab-actions"><button class="pill small copy-vocab" data-i="${i}">复制词条</button></div>
    </div>`;
  }).join("") : `<div class="section-hint">暂无词表</div>`;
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

function openCard(displayWord, extra) {
  const v = lookup(displayWord) || {};
  const local = dict[normalizeWord(displayWord)] || {};
  const merged = { ...v, ...extra, word: v.word || displayWord };
  const phonetic = merged.phonetic || local.p || "";
  $("#sheet-word").textContent = merged.word;
  $("#sheet-body").innerHTML = `
    ${phonetic ? `<div class="sheet-row"><div class="sheet-label">音标</div><div class="sheet-val sheet-phonetic">${esc(phonetic)}</div></div>` : ""}
    <div class="sheet-row"><div class="sheet-label">本文意思</div><div class="sheet-val">${esc((merged.pos ? merged.pos + " " : "") + (merged.context_zh || "词库未收录，看上下文理解"))}</div></div>
    ${(merged.base_zh || local.z) ? `<div class="sheet-row"><div class="sheet-label">常用义</div><div class="sheet-val">${esc(merged.base_zh || local.z)}</div></div>` : ""}
    ${merged.phrase ? `<div class="sheet-row"><div class="sheet-label">常用短语 / 用法</div><div class="sheet-val sheet-phrase">${esc(merged.phrase + (merged.usage ? " · " + merged.usage : ""))}</div></div>` : ""}
    ${merged.example ? `<div class="sheet-row"><div class="sheet-label">例句</div><div class="sheet-val">${esc(merged.example)}</div></div>` : ""}
  `;
  $("#btn-copy-card").onclick = () => copyText(cardText(merged, displayWord));
  $("#sheet-mask").hidden = false;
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

function renderDrills() {
  const drills = article.drills || [];
  const area = $("#drill-area");
  if (!drills.length) { area.innerHTML = `<div class="section-hint">暂无练习</div>`; return; }
  drillState = drills.map((d, idx) => ({
    answer: tokenize(d.en),
    pool: shuffle(tokenize(d.en)),
    picked: [],
    en: d.en,
    zh: d.zh || (article.sentences[d.sentence_index] || {}).zh || "",
    status: ""
  }));
  area.innerHTML = drillState.map((st, i) => `
    <div class="drill-card" data-d="${i}">
      <div class="drill-head">
        <span class="drill-num">第 ${i + 1} / ${drillState.length} 句</span>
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
  if (st.picked.length !== st.answer.length) {
    toast("还有词没选完");
    return;
  }
  let ok = true;
  st.picked = st.picked.map((p, k) => {
    const good = p.text === st.answer[k];
    if (!good) ok = false;
    return { ...p, ok: good };
  });
  st.status = ok ? "ok" : "bad";
  paintDrill(i);
}

function resetDrill(i) {
  const st = drillState[i];
  st.picked = [];
  st.status = "";
  paintDrill(i);
}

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
    const [aRes, dRes] = await Promise.all([
      fetch("data/article.json" + bust, { cache: "no-store" }),
      fetch("data/ecdict-lite.json", { cache: "force-cache" })
    ]);
    if (!aRes.ok) throw new Error("article.json " + aRes.status);
    article = await aRes.json();
    if (dRes.ok) dict = await dRes.json();
    buildWordIndex();
    renderArticle();
    renderVocab();
    renderDrills();
  } catch (e) {
    $("#sentences").innerHTML = `<div class="sentence">加载失败：${esc(e.message)}。请检查网络后点右上角刷新。</div>`;
  }
}

$$(".tab").forEach((btn) => btn.addEventListener("click", () => {
  $$(".tab").forEach((b) => b.classList.remove("active"));
  $$(".panel").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  $("#tab-" + btn.dataset.tab).classList.add("active");
  window.scrollTo({ top: 0, behavior: "instant" });
}));

$("#btn-reload").onclick = () => load(true);
$("#btn-to-drill").onclick = () => document.querySelector('.tab[data-tab="drill"]').click();
$("#btn-close-sheet").onclick = closeCard;
$("#sheet-mask").onclick = (e) => { if (e.target.id === "sheet-mask") closeCard(); };

$("#btn-copy-all").onclick = () => {
  const lines = [article.title || "", article.url || ""];
  (article.sentences || []).forEach((s) => lines.push("", s.en, s.zh));
  copyText(lines.join("\n"));
};

$("#sentences").addEventListener("click", (e) => {
  const copyEn = e.target.closest(".copy-en");
  if (copyEn) return copyText(article.sentences[+copyEn.dataset.i].en);
  const copyZh = e.target.closest(".copy-zh");
  if (copyZh) return copyText(article.sentences[+copyZh.dataset.i].zh);
  const w = e.target.closest(".w");
  if (w) {
    const s = article.sentences[+w.dataset.s];
    const ai = (s.words || []).find((x) => normalizeWord(x.word) === w.dataset.w);
    openCard(ai ? ai.word : w.dataset.w, ai || {});
  }
});

$("#vocab-list").addEventListener("click", (e) => {
  const b = e.target.closest(".copy-vocab");
  if (b) copyText(cardText(article.vocab[+b.dataset.i], article.vocab[+b.dataset.i].word));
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
