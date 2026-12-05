"""Cut one speech out of a scanned Public Papers volume (layout text) and reflow it into paragraphs.

Pages are two columns side by side. A numbered item heading ("2   Remarks at ...") runs across
both columns and splits the page into bands; each band is read left column, then right column.
An indented line starts a new paragraph.
"""
import json, re, sys
from collections import Counter

MONTHS = r"(January|February|March|April|May|June|July|August|September|October|November|December)"
DATE = MONTHS + r" \S{1,3}, ?\S{4}"
ITEM = re.compile(r"^\s{0,4}\[?[\dIil]{1,4}\]?\s{1,9}(?:\S{1,2}\s+)?[A-Z“\"]")       # "2    Remarks at a Reception for"
MON = r"(Jan|Feb|Mar|Apr|May|June|July|Aug|Sept|Oct|Nov|Dec)\.?"
HEAD = re.compile(r"Public Papers of the Presidents|Administration of [A-Z]"
                  r"|" + MON + r" ?\d{1,2}\s*(\[\S{1,5}\])?\s*$"              # "Jan. 11 [7]" at the right edge
                  r"|^\s*\[?\S{1,5}\]?\s+" + MON + r" ?\d{1,2}"                # "[7] Jan. 11" at the left edge
                  r"|[A-Z\]][a-z]+ (?:[A-Z]\. ?)?[A-Z][a-z]+(?:, Jr\.)?, [\di]\d{3}(\s+" + MON + r"|(\s+\S{1,5}){0,3}\s*$)") # "John F. Kennedy, 1962   Sept. 12"
LABEL = re.compile(r"(?:(?<=[.?!”\"] )|^)(?=(?:The President|Astronauts?(?: [A-Z][a-z]+)?|Audience members?|Q"
                   r"|(?:Mr|Mrs|Ms|Col|Lt|Gen|Dr|Senator|Representative)\.? (?:[A-Z][a-z]*\.? ){0,3}[A-Z][a-z]+(?:, Jr)?)\. )")

def gutter(lines):
    """Character column where the right-hand column starts on this page."""
    width = max((len(l) for l in lines), default=0)
    c = Counter()
    for l in lines:
        if len(l.strip()) < 15: continue                 # page numbers and stray marks say nothing about columns
        for m in re.finditer(r" {3,}(?=\S)", l):
            if 0.35 * width < m.end() < 0.65 * width: c[m.end()] += 1
    long_lines = [l for l in lines if len(l.strip()) > 0.5 * width]
    if not c: return None
    # the column edge wobbles a few characters, so count starts within 2 of each position
    best = max(c, key=lambda x: sum(c[x + d] for d in range(-2, 3)))
    if sum(c[best + d] for d in range(-2, 3)) < max(3, 0.3 * len(long_lines)): return None   # one column across the page
    return best

def page_stream(text):
    """(line, starts_paragraph, is_heading) in reading order for one page."""
    lines = text.split("\n")
    body = [l for l in lines if l.strip()]
    for top in body[:2]:                              # running heads sit on the first line or two
        if HEAD.search(top) and len(re.sub(r"\s{3,}", " ", top.strip())) < 70: lines.remove(top)
    out, band = [], []

    def split(l, g):
        """Split one line at the whitespace run nearest the gutter (scans wobble a few characters)."""
        best = None
        for m in re.finditer(r" {2,}(?=\S)", l):
            if abs(m.end() - g) <= 6 and (best is None or abs(m.end() - g) < abs(best - g)): best = m.end()
        if best is None: best = g if len(l) > g and l[g - 1:g + 1].strip() == "" else (len(l) if len(l) <= g else g)
        return l[:best], best, l[best:]

    def flush():
        if not band: return
        g = gutter(band)
        cols = [[], []]
        for l in band:
            left, at, right = split(l.rstrip(), g) if g else (l.rstrip(), len(l), "")
            cols[0].append((len(left) - len(left.lstrip()), left.strip()))
            cols[1].append((at + len(right) - len(right.lstrip()), right.strip()))
        for col in cols:
            col = [(i, s) for i, s in col if s]
            col = [(i, re.sub(r"\s{3,}\S{1,2}$", "", s)) for i, s in col]          # stray margin letters
            ind = min((i for i, s in col), default=0)
            prev = ""
            for i, s in col:
                if re.fullmatch(r"[\divxlI\[\]\s.°]{1,8}", s): continue           # page numbers
                if re.fullmatch(r"\d{2,3}-\d{3}\W+\d{2}\W+vol\.?.*", s): continue  # printer's job number at the page foot
                para = (i - ind >= 2 and re.search(r"[.?!:\"”—]$", prev) is not None) or i - ind >= 3
                out.append((s, para, False)); prev = s
        band.clear()
    for k, l in enumerate(lines):
        if re.fullmatch(r"\s*(\S{1,12}\s+)?Administration of [A-Z][\w. ]+?(, ?\d{4})?(\s+\S{1,12})?\s*"
                        r"|\s*PRESIDENTIAL DOCUMENTS\s*|\s*Week Ending \w+, \w+ \d{1,2}, ?\d{4}\s*", l): continue  # Carter-era running heads
        if re.fullmatch(r"\s*\[[^\]]*(delivered|broadcast|Delivered|Broadcast)[^\]]*\]\s*", l): continue  # editors' delivery note
        # an item heading: numbered line with its date within the next few lines
        if ITEM.match(l) and any(re.search(DATE, x) for x in lines[k:k + 4]):
            flush(); out.append((re.sub(r"\s{2,}", " ", l.strip()), True, True)); continue
        # Ford-era volumes put the item number on a line of its own, with the title below it
        nxt = lines[k + 1].strip() if k + 1 < len(lines) else ""
        if re.fullmatch(r"\s*\d{1,4}\s*", l) and nxt[:1].isupper() and any(re.search(DATE, x) for x in lines[k + 1:k + 4]):
            flush(); lines[k + 1] = ""; out.append((l.strip() + " " + nxt, True, True)); continue
        band.append(l)
    flush()
    return out

def speech_lines(pages, start, heading):
    stream = []
    for p in pages[start:start + 40]: stream += page_stream(p)
    i = next((k for k, (s, _, h) in enumerate(stream) if h and heading in s), None)
    if i is None:   # later volumes put an unnumbered heading inside the column
        i = next((k for k, (s, _, h) in enumerate(stream) if s.startswith(heading)), None)
    if i is None: raise SystemExit(f"heading not found: {heading}")
    # skip heading continuation lines up to and including the date line
    j = i
    while not re.search(DATE, stream[j][0]): j += 1
    out = []
    COMPOUNDS.clear()
    for s, _, _ in stream[j + 1:]: COMPOUNDS.update(m.lower() for m in re.findall(r"\b\w+-\w+\b", s))
    for s, para, head in stream[j + 1:]:
        if head or re.match(r"(?i)note:", s): break
        if re.fullmatch(r"\[(Delivered|Broadcast)[^\]]*\]", s): continue
        out.append((s, para))
    return out

WORDS = {w.strip().lower() for w in open("/usr/share/dict/words")}
COMPOUNDS = set()   # hyphenated words seen mid-line in the current speech ("full-time")

def real_word(w):
    """In the dictionary, allowing common endings ("destroying", "carpools")."""
    w = w.lower()
    stems = {w} | {re.sub(e + "$", r, w) for e, r in [("s", ""), ("es", ""), ("ed", ""), ("ed", "e"), ("ing", ""), ("ing", "e"),
                                                       ("ly", ""), ("ers?", ""), ("ies", "y"), ("ied", "y"), ("ment", ""), ("ness", "")]}
    return any(x in WORDS for x in stems)

def join_hyphen(cur, s):
    """A line ending in '-': drop the hyphen only if the joined word is a real word ("cam-" + "paign")."""
    head = re.search(r"(\w+)-$", cur).group(1)
    tail = re.match(r"\w+", s)
    if tail and f"{head}-{tail.group(0)}".lower() in COMPOUNDS: return cur + s
    if tail and not s[0].isupper():
        joined = (head + tail.group(0)).lower()
        if real_word(joined):
            return cur[:-1] + s
    return cur + s                                  # a real hyphen: "Taft-Hartley", "low-rent"

def reflow(lines):
    paras, cur = [], ""
    for s, para in lines:
        if para and cur: paras.append(cur); cur = ""
        if cur.endswith("­"):                  # soft hyphen: a word broken at the line end
            head, tail = re.search(r"(\w*)\W$", cur).group(1), re.match(r"\w*", s).group(0)
            keep = f"{head}-{tail}".lower() in COMPOUNDS or (
                not real_word(head + tail) and head.lower() in WORDS and tail.lower() in WORDS and len(head) > 2 and len(tail) > 3)
            cur = cur[:-1] + ("-" if keep else "") + s
        elif re.search(r"\w-$", cur):
            cur = join_hyphen(cur, s)
        else:
            cur = (cur + " " + s) if cur else s
    if cur: paras.append(cur)
    fix = lambda p: re.sub(r"\s+", " ", p.replace("­", "")).strip()
    dialogue = any(re.match(r"The President\. ", fix(p)) for p in paras) or any("The President. " in fix(p) for p in paras)
    out, president_speaking = [], True
    for p in paras:
        pieces = LABEL.split(fix(p)) if dialogue else [fix(p)]
        for piece in pieces:
            piece = piece.strip()
            if not piece: continue
            if dialogue and LABEL.match(piece) and not piece.startswith("The President. "): president_speaking = False
            elif piece.startswith("The President. "): president_speaking = True
            if president_speaking: out.append(re.sub(r"^The President\. ", "", piece))
    return out

if __name__ == "__main__":
    pages = json.load(open(sys.argv[1]))
    print("\n\n".join(reflow(speech_lines(pages, int(sys.argv[2]), sys.argv[3]))))
