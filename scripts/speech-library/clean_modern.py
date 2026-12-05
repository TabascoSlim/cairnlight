"""Turn GovInfo Public Papers pages (HTML 1991-2008, XML 2009+) into plain speech transcripts."""
import sys, re, os, html, json

STAGE = re.compile(r"\s*\[\s*(laughter|applause)\s*\]\s*", re.I)
NAMES = {"ghw-bush": "George H. W. Bush", "clinton": "William J. Clinton",
         "gw-bush": "George W. Bush", "obama": "Barack Obama"}

DIRECTION = re.compile(r"\s*\[(At this point|The President)[^\]]*\]\s*")

def tidy(p):
    p = DIRECTION.sub(" ", p)
    p = p.replace("``", "\u201c").replace("''", "\u201d")
    p = STAGE.sub(" ", p)
    p = re.sub(r"--\s*\[\s*(laughter|applause)\s*\]\s*--", "--", p, flags=re.I)
    # Removing "[Laughter]" from "--[Laughter]--" leaves two dashes with a gap: keep one.
    p = re.sub(r"(--|—)\s+(?:--|—)", r"\1", p)
    p = re.sub(r"\s+", " ", p).strip()
    p = re.sub(r"\s+([,.;:?!])", r"\1", p)
    p = re.sub(r"\b([A-Za-z]+)- ([a-z]+)\b", join_line_hyphen, p)
    return p

def join_line_hyphen(m):
    """A word broken at a line end ("dis- pute", "last- ditch"): drop the hyphen only if the joined
    form is a word. "pre- and post-war" keeps its space."""
    head, tail = m.group(1), m.group(2)
    if tail in ("and", "or", "nor", "to"): return m.group(0)
    return head + tail if is_word(head + tail) else f"{head}-{tail}"

def speaker_only(paras):
    """Keep the President's words: drop audience and heckler lines, strip the speaker label."""
    out = []
    for p in paras:
        if re.match(r"(Audience members?|Representative [A-Z][\w.]*(?: [A-Z][\w.]*)*)\. ", p): continue
        out.append(re.sub(r"^The President\. ", "", p))
    return out

def from_html(raw):
    body = html.unescape(re.search(r"<pre>(.*)</pre>", raw, re.S).group(1))
    # A broken index tag can spill the rest of a full name into the text: "<Clark, Laurel> Blair Salton
    # Capt. David Brown" (her full name is Laurel Blair Salton Clark). Drop the spilled words.
    body = re.sub(r"(<[A-Z][^<>]*>)\s*(?:[A-Z][a-z]+\s+){1,3}(?=(?:Capt|Col|Lt|Dr|Mr|Mrs|Ms|Comdr|Gen)\.)", r"\1 ", body)
    body = re.sub(r"<[^>]+>", "", body)
    lines = body.split("\n")
    # drop bracketed header lines and page markers
    lines = [l for l in lines if not re.match(r"\s*\[(\[Page [^\]]*\]|Public Papers|From the U\.S\.|Pages? |[A-Z][a-z]+ \d{1,2}, \d{4}\])", l) and "<DOC>" not in l and "</DOC>" not in l]
    text = "\n".join(lines).strip("\n")
    # title + date lines come first, then a blank line; body paragraphs start with 4 spaces
    m = re.search(r"\n {4}\S", "\n" + text)
    head, rest = text[:m.start()], text[m.start():]
    paras, cur = [], []
    for l in rest.split("\n"):
        if re.match(r"\s*Note: ", l) or re.match(r"\s*NOTE: ", l): break
        if l.startswith("    ") and cur: paras.append(" ".join(cur)); cur = []
        if l.strip(): cur.append(l.strip())
    if cur: paras.append(" ".join(cur))
    return speaker_only([tidy(p) for p in paras if tidy(p)])

VOCAB = {w.strip().lower() for w in open("/usr/share/dict/words")}

def is_word(w):
    w = w.lower()
    if len(w) == 1 and w not in "ai": return False   # the dictionary lists every letter
    return any(c in VOCAB for c in {w, w[:-1] if w.endswith("s") else w, w[:-2] if w.endswith("ed") else w, w[:-1] if w.endswith("d") else w}) or w in EXTRA

def mend_breaks(raw):
    """GovInfo XML sometimes breaks a word across lines ("medi" / "cal"); a plain line break is otherwise a space."""
    raw = re.sub(r"(\d)\s*\n\s*1/2\b", "\\1\u00bd", raw)
    out, pos = [], 0
    for m in re.finditer(r"(\w+)([ \t]*)\n\s*(?:<PRTPAGE[^>]*/>\s*)?(?=(\w+))", raw):
        a, gap, b = m.group(1), m.group(2), m.group(3)
        join = not gap and (not is_word(a) or not is_word(b)) and is_word(a + b)
        out.append(raw[pos:m.start()] + a + ("" if join else " ")); pos = m.end()
    out.append(raw[pos:])
    return "".join(out)

EXTRA = set()

def from_xml(raw):
    raw = mend_breaks(raw)
    raw = re.sub(r"<note>.*?</note>", "", raw, flags=re.S)
    raw = re.sub(r"<FOOTNOTES>.*?</FOOTNOTES>", "", raw, flags=re.S)
    # A paragraph that runs across a printed page is split into two <para>s around the page marker.
    # Join them again when the first half doesn't end a sentence or the second starts lowercase.
    raw = re.sub(r"([^.?!:\"”’)\]\s])\s*</para(?:-indent|-ital)?>\s*<PRTPAGE[^>]*/?>\s*<para(?:-indent|-ital)?>\s*", r"\1 ", raw)
    raw = re.sub(r"</para(?:-indent|-ital)?>\s*<PRTPAGE[^>]*/?>\s*<para(?:-indent|-ital)?>\s*(?=[a-z])", " ", raw)
    raw = re.sub(r"<PRTPAGE[^>]*/?>", "", raw)
    raw = re.sub(r'<A CLASS="footnote".*?</A>', "", raw, flags=re.S)
    paras = re.findall(r"<para(?:-indent|-ital)?>(.*?)</para(?:-indent|-ital)?>", raw, re.S)
    out = []
    for p in paras:
        p = re.sub(r"<[^>]+>", "", p)
        p = html.unescape(p)
        p = tidy(p)
        if p: out.append(p)
    return speaker_only(out)

def main(picks, index, rawdir, outdir, retrieved):
    import glob
    for f in glob.glob(os.path.join(rawdir, "*.html")):   # HTML-era speeches have no broken words: use them as extra vocabulary
        EXTRA.update(w.lower() for w in re.findall(r"[A-Za-z]+", open(f, encoding="utf-8").read()))
    idx = {l.split("\t")[2]: l.rstrip("\n").split("\t") for l in open(index)}
    os.makedirs(outdir, exist_ok=True)
    for line in open(picks):
        gid, sp, slug = line.rstrip("\n").split("\t")
        date, _, _, _, title = idx[gid]
        title = html.unescape(title)
        pkg = gid.split("-doc-")[0]
        ext = "xml" if os.path.exists(f"{rawdir}/{gid}.xml") else "html"
        raw = open(f"{rawdir}/{gid}.{ext}", encoding="utf-8").read()
        paras = from_xml(raw) if ext == "xml" else from_html(raw)
        src_text = f"https://www.govinfo.gov/content/pkg/{pkg}/{ext}/{gid}.{'htm' if ext == 'html' else 'xml'}"
        fm = [ "---", f"title: {json.dumps(title)}", f"date: {date}", f"speaker: {NAMES[sp]}",
               f"source: https://www.govinfo.gov/app/details/{pkg}/{gid}", f"source_text: {src_text}",
               f"text_origin: born-digital", f"retrieved: {retrieved}", "---", "", f"# {title}", "", "" ]
        name = f"{date}_{sp}_{slug}.md"
        open(os.path.join(outdir, name), "w").write("\n".join(fm) + "\n\n".join(paras) + "\n")
        print(name, len(paras), sum(len(p.split()) for p in paras))

if __name__ == "__main__":
    main(*sys.argv[1:6])
