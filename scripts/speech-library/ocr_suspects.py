"""Flag likely OCR errors in scanned transcripts: odd letter/digit mixes and lowercase words in no dictionary."""
import re, sys, glob, os
vocab = {w.strip().lower() for w in open("/usr/share/dict/words")}
for f in glob.glob(os.path.join(sys.argv[2], "*.md")):
    vocab |= {w.lower() for w in re.findall(r"[A-Za-z]+", open(f).read())}
def known(w):
    w = w.lower()
    cands = {w, re.sub(r"s$", "", w), re.sub(r"es$", "", w), re.sub(r"ed$", "", w), re.sub(r"ing$", "", w), w[:-1] + "e" if w.endswith("d") else w, re.sub(r"ies$", "y", w), re.sub(r"ied$", "y", w),
             re.sub(r"ing$", "e", w), re.sub(r"(.)\1ing$", r"\1", w), re.sub(r"(.)\1ed$", r"\1", w), re.sub(r"ily$", "y", w),
             re.sub(r"ness$", "", w), re.sub(r"ment$", "", w), re.sub(r"ly$", "", w), re.sub(r"ers?$", "", w), re.sub(r"est$", "", w)}
    return any(c in vocab for c in cands if c)
for f in sorted(glob.glob(os.path.join(sys.argv[1], "*.md"))):
    body = open(f).read().split("---", 2)[2]
    for m in re.finditer(r"[^\s—]+", body):
        tok = m.group(0); word = re.sub(r"^[^\w]+|[^\w]+$", "", tok)
        word = re.sub(r"[’']s$", "", word)
        if not word: continue
        bad = bool(re.search(r"[A-Za-z]\d|\d[A-Za-z]", word)) and not re.fullmatch(r"\d+(st|nd|rd|th|s|’s)", word)
        bad = bad or any(not known(p) for p in re.split(r"[-’']", word) if p.isalpha() and p.islower())
        bad = bad or re.search(r"[^\w\s.,;:!?“”\"’'()\-—$%&/]", tok) is not None
        if bad: print(f"{os.path.basename(f)[:34]}\t{tok}\t…{body[max(0,m.start()-35):m.end()+25].replace(chr(10),' ')}…")
