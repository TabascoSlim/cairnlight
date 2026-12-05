"""Write the tags in tags.tsv into each speech's front matter.

Usage: python3 apply_tags.py tags.tsv <speech-library-dir>

Puts event_type, audience, topics and tone right after the speaker line, replacing any
earlier values, so it is safe to run again after editing tags.tsv.
"""
import csv, os, re, sys

FIELDS = ["event_type", "audience", "topics", "tone"]

def apply(path, row):
    text = open(path, encoding="utf-8").read()
    _, fm, body = text.split("---\n", 2)
    lines = [l for l in fm.splitlines() if l.split(":", 1)[0] not in FIELDS]
    at = next(i for i, l in enumerate(lines) if l.startswith("speaker:")) + 1
    topics = ", ".join(t.strip() for t in row["topics"].split(","))
    new = [f"event_type: {row['event_type']}", f"audience: {row['audience']}",
           f"topics: [{topics}]", f"tone: {row['tone']}"]
    lines[at:at] = new
    open(path, "w", encoding="utf-8").write("---\n" + "\n".join(lines) + "\n---\n" + body)

if __name__ == "__main__":
    rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8"), delimiter="\t"))
    folder = sys.argv[2]
    names = {f[:-3] for f in os.listdir(folder) if f.endswith(".md")}
    for row in rows:
        if row["file"] not in names: sys.exit(f"no such speech: {row['file']}")
        apply(os.path.join(folder, row["file"] + ".md"), row)
    missing = names - {r["file"] for r in rows}
    if missing: sys.exit("no tags for: " + ", ".join(sorted(missing)))
    print(f"tagged {len(rows)} speeches")
