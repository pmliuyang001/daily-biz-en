#!/usr/bin/env python3
"""每日抓取一篇创业/AI/商业英文短文，用豆包加工成 App 所需的 JSON。仅用标准库。"""
import argparse
import datetime as dt
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
ARCHIVE = DATA / "archive"

ARK_BASE = os.environ.get("ARK_BASE", "https://ark.cn-beijing.volces.com/api/v3")
ARK_MODEL = os.environ.get("ARK_MODEL", "doubao-seed-2-0-mini-260428")

UA = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/rss+xml,application/xml,text/xml,*/*",
}
CONTENT_NS = "{http://purl.org/rss/1.0/modules/content/}encoded"
ATOM_NS = "{http://www.w3.org/2005/Atom}"

FEEDS = [
    ("Y Combinator", "https://www.ycombinator.com/blog/rss.xml"),
    ("MIT Technology Review", "https://www.technologyreview.com/feed/"),
    ("Lenny's Newsletter", "https://www.lennysnewsletter.com/feed"),
    ("Stratechery", "https://stratechery.com/feed/"),
    ("One Useful Thing", "https://www.oneusefulthing.org/feed"),
    ("The Verge", "https://www.theverge.com/rss/index.xml"),
    ("TechCrunch", "https://techcrunch.com/feed/"),
]

TOPIC_WORDS = [
    "ai", "artificial intelligence", "startup", "founder", "venture", "funding",
    "business", "market", "product", "customer", "revenue", "growth", "saas",
    "entrepreneur", "company", "ceo", "investor", "strategy", "tech", "software",
    "agent", "model", "automation", "pricing", "scale", "commerce", "profit",
]


def load_env():
    env_file = ROOT / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def clean_html(raw):
    raw = re.sub(r"<(script|style)[^>]*>[\s\S]*?</\1>", " ", raw, flags=re.I)
    raw = re.sub(r"<br\s*/?>|</p>|</div>|</li>|</h[1-6]>", "\n", raw, flags=re.I)
    raw = re.sub(r"<[^>]+>", " ", raw)
    raw = html.unescape(raw)
    raw = raw.replace("\u00a0", " ").replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    raw = re.sub(r"[ \t]+", " ", raw)
    raw = re.sub(r"\n\s*\n+", "\n", raw)
    return raw.strip()


def word_count(text):
    return len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)*|\d+", text))


def split_sentences(text):
    text = re.sub(r"\s+", " ", text).strip()
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])", text)
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if out and word_count(p) < 5:
            out[-1] += " " + p
        else:
            out.append(p)
    return out


def excerpt(text, min_words=220, max_words=380):
    """取开头若干完整句子，落在目标词数区间。"""
    sents = split_sentences(text)
    picked = []
    total = 0
    for s in sents:
        n = word_count(s)
        if picked and total + n > max_words:
            break
        picked.append(s)
        total += n
        if total >= min_words:
            break
    return " ".join(picked), total


def fetch_feed(name, url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=20) as r:
        root = ET.fromstring(r.read())
    items = root.findall(".//item")
    if not items:
        items = root.findall(f".//{ATOM_NS}entry")
    out = []
    for it in items[:25]:
        title = it.findtext("title") or it.findtext(f"{ATOM_NS}title") or ""
        link = it.findtext("link") or ""
        if not link:
            le = it.find(f"{ATOM_NS}link")
            link = le.attrib.get("href", "") if le is not None else ""
        body = it.findtext(CONTENT_NS) or it.findtext("description") or it.findtext(f"{ATOM_NS}summary") or ""
        title = clean_html(title)
        body = clean_html(body)
        if not body or not link:
            continue
        out.append({"source": name, "title": title, "url": link.strip(), "body": body})
    return out


def score(item):
    blob = (item["title"] + " " + item["body"][:2500]).lower()
    hits = sum(1 for w in TOPIC_WORDS if re.search(r"\b" + re.escape(w) + r"\b", blob))
    wc = word_count(item["body"])
    length_fit = 1.0 if 400 <= wc <= 5000 else (0.5 if wc >= 200 else 0.1)
    return hits * 10 * length_fit + min(wc, 1500) / 300


def pick_article(history):
    candidates = []
    for name, url in FEEDS:
        try:
            candidates.extend(fetch_feed(name, url))
            print(f"[feed] ok  {name}", file=sys.stderr)
        except Exception as e:
            print(f"[feed] fail {name}: {type(e).__name__}", file=sys.stderr)
    used = set(history.get("urls", []))
    candidates = [c for c in candidates if c["url"] not in used and word_count(c["body"]) >= 240]
    if not candidates:
        raise RuntimeError("没有可用的新文章，检查 RSS 源或历史记录")
    candidates.sort(key=score, reverse=True)
    for c in candidates[:8]:
        body, wc = excerpt(c["body"])
        if wc >= 180:
            c["excerpt"] = body
            c["excerpt_wc"] = wc
            return c
    raise RuntimeError("候选文章正文长度都不够")


def chat_json(system, user):
    import http.client
    api_key = os.environ.get("ARK_API_KEY")
    if not api_key:
        raise RuntimeError("缺少 ARK_API_KEY")
    host = urllib.parse.urlparse(ARK_BASE).netloc
    path = urllib.parse.urlparse(ARK_BASE).path.rstrip("/") + "/chat/completions"
    payload = {
        "model": ARK_MODEL,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
    }
    conn = http.client.HTTPSConnection(host, timeout=120)
    conn.request("POST", path, json.dumps(payload, ensure_ascii=False).encode("utf-8"), {
        "Authorization": "Bearer " + api_key,
        "Content-Type": "application/json",
    })
    res = conn.getresponse()
    raw = res.read().decode("utf-8")
    conn.close()
    if res.status != 200:
        raise RuntimeError(f"API {res.status}: {raw[:400]}")
    data = json.loads(raw)
    content = data["choices"][0]["message"]["content"]
    content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content.strip())
    return json.loads(content)


SYSTEM_PROMPT = """你是给中文读者做英文精读的编辑，领域是创业、AI、商业。
只输出一个合法 JSON 对象，不要输出任何解释文字。
按给定句子原文逐句处理，不得改写、合并、拆分或增删英文原句。
JSON 结构：
{
  "title_zh": "标题的中文翻译",
  "summary_zh": "一句话中文摘要",
  "sentences": [
    {
      "i": 0,
      "zh": "该句自然准确的中文翻译",
      "phrases": [{"en": "原句中出现的常用短语或搭配", "zh": "中文意思", "usage": "简短用法说明，可为空字符串"}]
    }
  ],
  "vocab": [
    {
      "word": "原文中出现的英文单词或短语，小写原形",
      "phonetic": "IPA 音标，带斜杠，例如 /ˈstɑːtʌp/",
      "pos": "词性缩写，如 n. / v. / adj.",
      "context_zh": "在本文这句话里的准确意思",
      "base_zh": "最常用的中文释义",
      "phrase": "一个含该词的常用搭配或短语，附中文",
      "usage": "一句简短用法说明，可为空",
      "sentence_index": 0
    }
  ]
}
要求：
- sentences 数量必须与输入完全一致，i 从 0 开始递增。
- 每句 phrases 最多 2 条，只挑有学习价值的，没有就给空数组。
- vocab 挑 6 到 9 个对创业/AI/商业阅读最有用的词，不要挑过于简单的词，不要重复。
- 所有中文用简体中文。
"""


def build_article(item, ai):
    sentences_in = split_sentences(item["excerpt"])
    zh_by_i = {}
    phrases_by_i = {}
    for s in ai.get("sentences", []):
        try:
            idx = int(s["i"])
        except (KeyError, ValueError, TypeError):
            continue
        zh_by_i[idx] = s.get("zh", "")
        phrases_by_i[idx] = s.get("phrases", []) or []

    vocab = []
    seen = set()
    for v in ai.get("vocab", []):
        w = str(v.get("word", "")).strip().lower()
        if not w or w in seen:
            continue
        seen.add(w)
        try:
            si = int(v.get("sentence_index", 0))
        except (ValueError, TypeError):
            si = 0
        si = max(0, min(si, len(sentences_in) - 1))
        vocab.append({
            "word": w,
            "phonetic": v.get("phonetic", ""),
            "pos": v.get("pos", ""),
            "context_zh": v.get("context_zh", ""),
            "base_zh": v.get("base_zh", ""),
            "phrase": v.get("phrase", ""),
            "usage": v.get("usage", ""),
            "sentence_index": si,
        })

    # 给句子挂上出现在该句里的词卡，点词优先显示语境义
    vocab_by_sentence = {}
    for v in vocab:
        vocab_by_sentence.setdefault(v["sentence_index"], []).append(v)

    sentences = []
    for i, en in enumerate(sentences_in):
        s_vocab = vocab_by_sentence.get(i, [])
        sentences.append({
            "en": en,
            "zh": zh_by_i.get(i, ""),
            "words": s_vocab,
            "phrases": phrases_by_i.get(i, []),
        })

    # 练习：挑包含核心词最多的 4 句，词数不超过 28，避免过长
    focus = {v["word"] for v in vocab}
    ranked = []
    for i, s in enumerate(sentences):
        tokens = re.findall(r"[a-z]+", s["en"].lower())
        hits = sum(1 for t in tokens if t in focus)
        wc = word_count(s["en"])
        if 6 <= wc <= 24:
            ranked.append((hits, -wc, i))
    ranked.sort(reverse=True)
    drills = [{"sentence_index": i, "en": sentences[i]["en"], "zh": sentences[i]["zh"]}
              for _, _, i in ranked[:4]]

    return {
        "date": dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat(),
        "title": item["title"],
        "title_zh": ai.get("title_zh", ""),
        "summary_zh": ai.get("summary_zh", ""),
        "source": item["source"],
        "url": item["url"],
        "word_count": item["excerpt_wc"],
        "sentences": sentences,
        "vocab": vocab,
        "drills": drills,
    }


def main():
    load_env()
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只选文章，不调用 AI")
    ap.add_argument("--force-url", help="指定文章 URL（调试用）")
    args = ap.parse_args()

    DATA.mkdir(parents=True, exist_ok=True)
    ARCHIVE.mkdir(parents=True, exist_ok=True)
    hist_path = DATA / "history.json"
    history = json.loads(hist_path.read_text(encoding="utf-8")) if hist_path.exists() else {"urls": []}

    if args.force_url:
        item = None
        for name, url in FEEDS:
            try:
                for c in fetch_feed(name, url):
                    if c["url"] == args.force_url:
                        item = c
                        break
            except Exception:
                pass
            if item:
                break
        if not item:
            raise RuntimeError("force-url 未在 RSS 最近条目中找到")
        item["excerpt"], item["excerpt_wc"] = excerpt(item["body"])
    else:
        item = pick_article(history)

    print(f"[pick] {item['source']} | {item['title']} | {item['excerpt_wc']} words", file=sys.stderr)
    if args.dry_run:
        print(item["excerpt"])
        return

    numbered = "\n".join(f"[{i}] {s}" for i, s in enumerate(split_sentences(item["excerpt"])))
    ai = chat_json(SYSTEM_PROMPT, f"标题：{item['title']}\n\n逐句原文：\n{numbered}")
    article = build_article(item, ai)

    today = article["date"]
    (DATA / "article.json").write_text(json.dumps(article, ensure_ascii=False, indent=2), encoding="utf-8")
    (ARCHIVE / f"{today}.json").write_text(json.dumps(article, ensure_ascii=False, indent=2), encoding="utf-8")
    history["urls"] = ([item["url"]] + [u for u in history.get("urls", []) if u != item["url"]])[:120]
    hist_path.write_text(json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[done] {today} | {len(article['sentences'])} sentences | {len(article['vocab'])} vocab | {len(article['drills'])} drills", file=sys.stderr)


if __name__ == "__main__":
    main()
