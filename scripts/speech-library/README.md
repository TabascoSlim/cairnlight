# Building the speech library

How the 50 transcripts in `speech-library/` were made. All text comes from the *Public Papers of the Presidents* on [GovInfo](https://www.govinfo.gov/app/collection/ppp), published by the U.S. Government Publishing Office. Works of the U.S. federal government are in the public domain.

Each transcript keeps only the President's own words. These are removed: editors' notes ("NOTE: The President spoke at…"), headnotes, footnotes, page numbers and running heads, stage directions ("[Laughter]", "[At this point…]"), and lines spoken by anyone else (audience members, astronauts on a call, reporters). Every file names its GovInfo source in its front matter.

## Two kinds of source

| Years | GovInfo format | Script |
| --- | --- | --- |
| 1991–2017 | One page per document: plain text (HTML) to 2008, XML from 2009 | `clean_modern.py` |
| 1949–1979 | Whole printed volumes, scanned, with a text layer from optical character recognition (OCR) | `pdf_layout.py`, then `build_scanned.py` (uses `extract_scanned.py`) |

The scanned volumes print two columns per page, so `pdf_layout.py` keeps each line's position. `extract_scanned.py` then reads the left column before the right, finds the speech by its numbered heading, stops at the editors' note, and rebuilds paragraphs from the indents. It also mends words broken across lines, keeping real hyphens ("Taft-Hartley", "full-time").

## Checks

- `ocr_suspects.py` lists words in the scanned transcripts that look like OCR errors. Each real error was fixed by hand and logged in `ocr_corrections.tsv`, as file, wrong text and corrected text. `build_scanned.py` applies the log and warns if an entry no longer matches.
- `spotcheck.py` compares a transcript word for word with the copy on the [American Presidency Project](https://www.presidency.ucsb.edu) (UC Santa Barbara). Five speeches were checked, three scanned and two born-digital. All matched 99.4–100% after the logged corrections. The remaining differences are fractions written as "5 1/2" instead of "5½", and search keywords that site adds to its pages.

## Rerunning

The scripts need Python 3 and `pypdf` (`python3 -m venv venv && venv/bin/pip install pypdf`). Downloads go in a scratch folder, never in the repo. The scanned volumes are 170 MB to 1 GB each.

1. Download each volume's metadata (`https://www.govinfo.gov/metadata/pkg/<package>/mods.xml`), then run `index_mods.py` to list every document with its date and ID.
2. For 1991–2017, download the files named in `picks_modern.tsv` and run `clean_modern.py picks_modern.tsv index.tsv <raw-dir> <out-dir> <date>`.
3. For 1949–1979, download the volume PDFs named in `picks_scanned.tsv`, run `pdf_layout.py <volume.pdf> <layout-dir>/<package>.json` for each, then run `build_scanned.py picks_scanned.tsv <layout-dir> <out-dir> <date>`. Keep `ocr_corrections.tsv` next to `picks_scanned.tsv`.
4. Add the tags: `python3 apply_tags.py tags.tsv <out-dir>` writes `event_type`, `audience`, `topics` and `tone` from `tags.tsv` into each file. The allowed values are in [docs/SPEECH_RULES.md](../../docs/SPEECH_RULES.md).
5. Run `npm run check:speeches` from the repo root. It lists any file that breaks a naming or tagging rule.
