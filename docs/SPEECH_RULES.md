# Speech library rules

How every file in `speech-library/` is named and tagged. Fixed names and a short list of allowed tags keep search, filters and the "draft in their voice" feature reliable: a speech tagged `space` is always tagged `space`, never `Space`, `space program` or `NASA`.

Check every file with:

```bash
npm run check:speeches
```

It lists each file that breaks a rule, with the rule's code (N1, F4…), and ends with a count. It exits with an error if any file fails. The allowed values live in `src/lib/speeches/rules.ts`, and a test fails if that file and this page disagree.

## File names

**N1.** `YYYY-MM-DD_speaker_short-name.md`, all lowercase. Underscores separate the three parts, and hyphens join words inside a part. The short name is 1 to 6 words, for example `1961-01-20_kennedy_inaugural.md` or `2003-02-01_gw-bush_columbia-shuttle-address.md`.

**N2.** The date is the day the speech was given. It must be a real date and match `date` in the front matter.

**N3.** The speaker part is one of these, and `speaker` in the front matter is the matching full name:

| Speaker part | `speaker` | Speaker part | `speaker` |
| --- | --- | --- | --- |
| `truman` | Harry S. Truman | `carter` | Jimmy Carter |
| `eisenhower` | Dwight D. Eisenhower | `ghw-bush` | George H. W. Bush |
| `kennedy` | John F. Kennedy | `clinton` | William J. Clinton |
| `johnson` | Lyndon B. Johnson | `gw-bush` | George W. Bush |
| `nixon` | Richard Nixon | `obama` | Barack Obama |
| `ford` | Gerald R. Ford | | |

## Front matter

**F1.** Each file starts with YAML front matter between `---` lines.

**F2.** It has exactly these fields, no more and none empty:

```yaml
title: "Address at Rice University in Houston on the Nation's Space Effort"
date: 1962-09-12
speaker: John F. Kennedy
event_type: remarks
audience: university
topics: [space, science-technology, education]
tone: hopeful
source: https://www.govinfo.gov/app/details/PPP-1962-book1
source_text: https://www.govinfo.gov/content/pkg/PPP-1962-book1/pdf/PPP-1962-book1.pdf#page=728
text_origin: scanned-ocr
retrieved: 2026-12-04
```

**F3.** `date` is written `YYYY-MM-DD`.

**F4.** `event_type`, `audience` and `tone` each take one value from these lists:

- **event_type:** `inaugural`, `state-of-the-union`, `joint-session` (any other speech to both houses of Congress), `address-to-the-nation`, `farewell`, `commencement`, `memorial` (memorial services and eulogies), `acceptance` (a nomination or an award), `remarks` (everything else: visits, ceremonies, signings, dedications)
- **audience** (who was in front of the speaker; a speech broadcast from an office is `nation`): `nation`, `congress`, `graduates`, `university`, `space-workforce`, `astronauts`, `mourners`, `party-delegates`, `international`, `invited-guests`
- **tone** (the main feeling of the whole speech): `hopeful`, `resolute`, `urgent`, `solemn`, `consoling`, `celebratory`, `reflective`

**F5.** `topics` lists 1 to 3 of these, most important first, with no repeats: `space`, `science-technology`, `economy`, `health-care`, `energy`, `education`, `civil-rights`, `democracy`, `national-unity`, `foreign-policy`, `war-and-peace`, `terrorism`, `disaster-recovery`, `grief-and-healing`, `faith`, `leadership-transition`. Tag a topic only if a real part of the speech is about it, not a passing mention.

The values of `event_type`, `audience`, `topics` and `tone` are also loaded as tags (set by `tagFields` in `src/lib/vaults.ts`). On the Search page, a tag with no search words, such as `space`, lists every speech tagged with it; a tag plus words finds passages only inside those speeches. An empty Search page shows every tag, grouped by field.

**F6.** `source` and `source_text` are GovInfo links: the document's page and the exact text that was used. `text_origin` is `born-digital` (published as text) or `scanned-ocr` (read from a scanned book). `retrieved` is the download date, `YYYY-MM-DD`.

## Body

**B1.** The first line after the front matter is `# ` followed by the title.

**B2.** Only the speaker's words. No editors' notes (`NOTE:`), stage directions (`[Laughter]`, `[Applause]`, `[At this point…]`) or lines by other people, and no gaps left where one was removed (`deserve-- --and`).

**B3.** At least 100 words.

## Adding or changing a speech

Add the row to `scripts/speech-library/tags.tsv`, run `python3 scripts/speech-library/apply_tags.py scripts/speech-library/tags.tsv speech-library`, then run the checker. To add a new allowed value, add it to this page and to `src/lib/speeches/rules.ts` together.
