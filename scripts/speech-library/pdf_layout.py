"""Dump every page of a scanned volume as layout text (columns kept side by side)."""
import sys, json, pypdf
from concurrent.futures import ProcessPoolExecutor

def chunk(args):
    path, lo, hi = args
    r = pypdf.PdfReader(path); out = []
    for i in range(lo, hi):
        try: out.append(r.pages[i].extract_text(extraction_mode="layout"))
        except Exception as e: out.append(f"<<ERR {e}>>")
    return out

if __name__ == "__main__":
    path, dest = sys.argv[1], sys.argv[2]
    n = len(pypdf.PdfReader(path).pages); step = 100
    with ProcessPoolExecutor(6) as ex:
        parts = ex.map(chunk, [(path, lo, min(n, lo + step)) for lo in range(0, n, step)])
        pages = [p for part in parts for p in part]
    json.dump(pages, open(dest, "w")); print(dest, len(pages))
