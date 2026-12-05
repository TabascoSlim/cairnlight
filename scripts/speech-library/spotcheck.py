"""Compare our transcript with an American Presidency Project copy, word by word."""
import sys, re, html, difflib
def words(t):
    t = t.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    t = re.sub(r"\[(laughter|applause)\]", " ", t, flags=re.I)
    t = re.sub(r"[—–-]+", " ", t)
    return re.findall(r"[a-z0-9$½']+", t.lower())
ours_raw = open(sys.argv[1]).read().split("---", 2)[2]
ours_raw = re.sub(r"^\s*# .*\n", "", ours_raw)
page = open(sys.argv[2], encoding="utf-8").read()
block = page[page.index("field-docs-content"):]
block = block[:block.index("</div>")]
paras = [html.unescape(re.sub(r"<[^>]+>", "", p)) for p in re.findall(r"<p[^>]*>(.*?)</p>", block, re.S)]
paras = [p for p in paras if not re.match(r"\s*(NOTE|Note):", p)]
a, b = words(ours_raw), words("\n".join(paras))
sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
print(f"{sys.argv[1].split('/')[-1]}: ours {len(a)} words, APP {len(b)} words, match {sm.ratio():.4f}")
for op, i1, i2, j1, j2 in sm.get_opcodes():
    if op == "equal": continue
    ctx = " ".join(a[max(0, i1 - 4):i1])
    print(f"  {op:7} …{ctx} | ours: {' '.join(a[i1:i2])[:120]!r} | APP: {' '.join(b[j1:j2])[:120]!r}")
