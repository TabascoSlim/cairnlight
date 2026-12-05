import sys, os, json, re, importlib.util
spec = importlib.util.spec_from_file_location("ex", os.path.join(os.path.dirname(__file__), "extract_scanned.py"))
ex = importlib.util.module_from_spec(spec); spec.loader.exec_module(ex)
NAMES = {"truman": "Harry S. Truman", "eisenhower": "Dwight D. Eisenhower", "kennedy": "John F. Kennedy",
         "johnson": "Lyndon B. Johnson", "nixon": "Richard Nixon", "ford": "Gerald R. Ford", "carter": "Jimmy Carter"}
picks, pagedir, outdir, retrieved = sys.argv[1:5]
os.makedirs(outdir, exist_ok=True)
for line in open(picks):
    pkg, page, heading, date, sp, slug, title = line.rstrip("\n").split("\t")
    jf = f"{pagedir}/{pkg}.json"
    if not os.path.exists(jf): print("SKIP (volume not ready)", pkg, slug); continue
    import re
    paras = ex.reflow(ex.speech_lines(json.load(open(jf)), int(page), heading))
    fm = ["---", f"title: {json.dumps(title)}", f"date: {date}", f"speaker: {NAMES[sp]}",
          f"source: https://www.govinfo.gov/app/details/{pkg}",
          f"source_text: https://www.govinfo.gov/content/pkg/{pkg}/pdf/{pkg}.pdf#page={int(page) + 1}",
          "text_origin: scanned-ocr", f"retrieved: {retrieved}", "---", "", f"# {title}", "", ""]
    if paras and len(paras[-1]) < 40 and NAMES[sp].split()[-1].lower() in paras[-1].lower(): paras = paras[:-1]   # signature line
    name = f"{date}_{sp}_{slug}.md"
    open(os.path.join(outdir, name), "w").write("\n".join(fm) + "\n\n".join(paras) + "\n")
    print(name, len(paras), sum(len(p.split()) for p in paras))

CAPS = r"[A-Z][A-Z ,'’&-]{3,}[A-Z]"

def section_headings(text):
    """Printed section headings ("IX. SPACE", "JUSTICE AND CHANGE") become Markdown ## headings."""
    head, body = text.split("\n# ", 1)
    title, rest = body.split("\n", 1)
    # a heading that the reflow glued onto the end of a paragraph
    rest = re.sub(r"(?<=[.!?”\"]) ((?:[IVX]{1,4})\. " + CAPS + r")(?=\n\n|$| [A-Z][a-z])", r"\n\n\1\n\n", rest)
    paras = [p.strip() for p in rest.split("\n\n") if p.strip()]
    split = []
    for p in paras:   # a heading glued to the start of the paragraph after it
        m = re.match(r"((?:[IVX]{1,4}\. )?" + CAPS + r")(?= [A-Z][a-z]| I )", p)
        if m and len(m.group(1).split()) >= 2: split += [m.group(1), p[m.end():].strip()]
        else: split.append(p)
    paras = split
    out = []
    for p in paras:
        p = {"n.": "II.", "m.": "III."}.get(p, p)                     # OCR of small-capital roman numerals
        if re.fullmatch(r"\d{4,6}[—-]\d{2}.*", p): continue           # printer's job number
        is_head = (re.fullmatch(r"[IVX]{1,4}\.( " + CAPS + ")?", p) or re.fullmatch(CAPS, p)
                   or (len(p.split()) <= 5 and re.fullmatch(r"(The )?[A-Z][a-z]+( [A-Z][a-z]+)*", p)))
        if is_head and out and out[-1].startswith("## ") and re.fullmatch(CAPS, p) and len(out[-1]) < 60:
            out[-1] += " " + p; continue                               # a heading wrapped onto two lines
        out.append(("## " + p) if is_head else p)
    return head + "\n# " + title + "\n\n" + "\n\n".join(out) + "\n"

# Apply the logged OCR corrections (each must match exactly once) and strip [Laughter]/[Applause] markers.
fixes = [l.rstrip("\n").split("\t") for l in open(os.path.join(os.path.dirname(picks), "ocr_corrections.tsv")) if l.strip()]
for name in sorted(os.listdir(outdir)):
    path = os.path.join(outdir, name); text = open(path).read()
    for f, wrong, right in fixes:
        if f != name: continue
        wrong, right = wrong.replace("\\n", "\n"), right.replace("\\n", "\n")
        n = text.count(wrong)
        if n != 1: print(f"CORRECTION NOT APPLIED ({n} matches): {name}: {wrong}")
        text = text.replace(wrong, right)
    text = re.sub(r"\s*\[\s*(laughter|applause)\s*\]\s*", " ", text, flags=re.I)
    text = re.sub(r"\bi9(\d\d)\b", r"19\1", text)
    text = re.sub(r"\n*\[(At this point|The President)[^\]]*\]\n*", "\n\n", text)   # stage directions
    text = section_headings(text)            # OCR reads the 1 in 1960 as i
    text = re.sub(r"—\s+—", "—", text).replace(" \n", "\n")
    open(path, "w").write(text)
