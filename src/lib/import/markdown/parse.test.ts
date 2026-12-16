import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listMarkdownFiles } from "../files";
import { parseNote } from "./parse";
import { isAttachment } from "./wikilinks";

const md = (...lines: string[]) => lines.join("\n");

describe("front matter", () => {
  it("parses YAML between --- fences on the first line", () => {
    const p = parseNote(md("---", "type: story", "order: 3", "---", "# Title"));
    expect(p.frontMatter).toEqual({ type: "story", order: 3 });
    expect(p.bodyStartLine).toBe(5);
  });

  it("returns an empty object and line 1 when there is no front matter", () => {
    const p = parseNote("# Just a note");
    expect(p.frontMatter).toEqual({});
    expect(p.bodyStartLine).toBe(1);
  });

  it("treats --- that isn't on line 1 as a horizontal rule, not front matter", () => {
    const p = parseNote(md("Intro", "---", "type: story", "---"));
    expect(p.frontMatter).toEqual({});
    expect(p.bodyStartLine).toBe(1);
  });

  it("ignores an opening --- with no closing fence", () => {
    const p = parseNote(md("---", "type: story", "Body text"));
    expect(p.frontMatter).toEqual({});
    expect(p.bodyStartLine).toBe(1);
  });

  it("does not throw on invalid YAML; reports the error instead", () => {
    const p = parseNote(md("---", "tags: [unclosed", "---", "Body #real"));
    expect(p.frontMatter).toEqual({});
    expect(p.frontMatterError).toBeTruthy();
    expect(p.bodyStartLine).toBe(4);
    expect(p.tags).toEqual(["real"]);
  });

  it("handles Windows line endings", () => {
    const p = parseNote("---\r\ntype: place\r\n---\r\n# Heading\r\nSee [[A]]\r\n");
    expect(p.frontMatter).toEqual({ type: "place" });
    expect(p.headings).toEqual([{ level: 1, text: "Heading", line: 4 }]);
    expect(p.links).toEqual([{ target: "A", embed: false, line: 5 }]);
  });

  it("handles an empty front matter block", () => {
    const p = parseNote(md("---", "---", "Body"));
    expect(p.frontMatter).toEqual({});
    expect(p.frontMatterError).toBeUndefined();
    expect(p.bodyStartLine).toBe(3);
  });
});

describe("front matter tags and aliases", () => {
  it("reads tags as a YAML list", () => {
    expect(parseNote(md("---", "tags: [story, heist]", "---")).frontMatterTags).toEqual(["story", "heist"]);
  });

  it("reads tags as a block list", () => {
    expect(parseNote(md("---", "tags:", "  - story", "  - heist", "---")).frontMatterTags).toEqual([
      "story",
      "heist",
    ]);
  });

  it("reads tags as a comma- or space-separated string", () => {
    expect(parseNote(md("---", "tags: story, heist", "---")).frontMatterTags).toEqual(["story", "heist"]);
    expect(parseNote(md("---", "tags: story heist", "---")).frontMatterTags).toEqual(["story", "heist"]);
  });

  it("accepts the singular `tag` key and strips a leading #", () => {
    expect(parseNote(md("---", "tag: '#place/london'", "---")).frontMatterTags).toEqual(["place/london"]);
  });

  it("reads aliases as a list, a string, or the singular `alias` key", () => {
    expect(parseNote(md("---", "aliases: [Watson, Dr Watson]", "---")).aliases).toEqual(["Watson", "Dr Watson"]);
    expect(parseNote(md("---", "aliases: Hugh Boone", "---")).aliases).toEqual(["Hugh Boone"]);
    expect(parseNote(md("---", "alias: Bradstreet", "---")).aliases).toEqual(["Bradstreet"]);
  });

  it("ignores non-string entries and empty values", () => {
    const p = parseNote(md("---", "tags: [story, 42, null, '']", "aliases:", "---"));
    expect(p.frontMatterTags).toEqual(["story"]);
    expect(p.aliases).toEqual([]);
  });

  it("keeps front matter tags separate from body tags, and merges both into `tags`", () => {
    const p = parseNote(md("---", "tags: [character, client]", "---", "Text #role/client and #Character"));
    expect(p.frontMatterTags).toEqual(["character", "client"]);
    expect(p.inlineTags).toEqual([
      { tag: "role/client", line: 4 },
      { tag: "Character", line: 4 },
    ]);
    // Obsidian tags are case-insensitive, so #Character doesn't add a second entry.
    expect(p.tags).toEqual(["character", "client", "role/client"]);
  });

  it("doesn't read the front matter's own lines as inline tags", () => {
    const p = parseNote(md("---", "tags:", "  - '#quoted'", "note: 'see #notatag'", "---", "Body"));
    expect(p.inlineTags).toEqual([]);
  });
});

describe("headings", () => {
  it("finds ATX headings with level, text and 1-based line", () => {
    const p = parseNote(md("# One", "text", "## Two", "###### Six"));
    expect(p.headings).toEqual([
      { level: 1, text: "One", line: 1 },
      { level: 2, text: "Two", line: 3 },
      { level: 6, text: "Six", line: 4 },
    ]);
  });

  it("needs a space after the hashes, so tags aren't headings", () => {
    expect(parseNote("#role/client").headings).toEqual([]);
  });

  it("rejects seven or more hashes", () => {
    expect(parseNote("####### Too deep").headings).toEqual([]);
  });

  it("strips optional closing hashes and surrounding spaces", () => {
    expect(parseNote("##   Title  ##").headings).toEqual([{ level: 2, text: "Title", line: 1 }]);
  });

  it("ignores headings inside fenced code", () => {
    expect(parseNote(md("```", "# not a heading", "```", "# Real")).headings).toEqual([
      { level: 1, text: "Real", line: 4 },
    ]);
  });

  it("counts lines from the top of the file, including front matter", () => {
    expect(parseNote(md("---", "type: x", "---", "", "## Here")).headings).toEqual([
      { level: 2, text: "Here", line: 5 },
    ]);
  });
});

describe("wikilinks", () => {
  it("finds a plain link", () => {
    expect(parseNote("See [[Irene Adler]].").links).toEqual([{ target: "Irene Adler", embed: false, line: 1 }]);
  });

  it("splits an alias after |", () => {
    expect(parseNote("[[John Watson|Dr Watson]]").links).toEqual([
      { target: "John Watson", alias: "Dr Watson", embed: false, line: 1 },
    ]);
  });

  it("splits a heading after #", () => {
    expect(parseNote("[[Stoke Moran#The house]]").links).toEqual([
      { target: "Stoke Moran", heading: "The house", embed: false, line: 1 },
    ]);
  });

  it("handles heading and alias together", () => {
    expect(parseNote("[[Holmes's Methods#Thinking it through|three pipes]]").links).toEqual([
      { target: "Holmes's Methods", heading: "Thinking it through", alias: "three pipes", embed: false, line: 1 },
    ]);
  });

  it("only splits on the first | (alias text may contain |)", () => {
    expect(parseNote("[[A|b | c]]").links[0]).toMatchObject({ target: "A", alias: "b | c" });
  });

  it("marks ![[embeds]]", () => {
    expect(parseNote("![[Stoke Moran#What Holmes finds]]").links).toEqual([
      { target: "Stoke Moran", heading: "What Holmes finds", embed: true, line: 1 },
    ]);
  });

  it("reads #^id as a block reference, not a heading", () => {
    expect(parseNote("[[Note#^abc123]]").links).toEqual([{ target: "Note", block: "abc123", embed: false, line: 1 }]);
  });

  it("gives an empty target for a link to a heading in the same note", () => {
    expect(parseNote("[[#The solution]]").links).toEqual([
      { target: "", heading: "The solution", embed: false, line: 1 },
    ]);
  });

  it("keeps folder paths as written (resolution happens later)", () => {
    expect(parseNote("[[Characters/Irene Adler]]").links[0].target).toBe("Characters/Irene Adler");
  });

  it("trims whitespace inside the brackets", () => {
    expect(parseNote("[[  Irene Adler  |  the woman ]]").links[0]).toMatchObject({
      target: "Irene Adler",
      alias: "the woman",
    });
  });

  it("treats \\| inside a table cell as the alias separator", () => {
    expect(parseNote("| [[John Watson\\|Watson]] | narrator |").links).toEqual([
      { target: "John Watson", alias: "Watson", embed: false, line: 1 },
    ]);
  });

  it("finds several links on one line, in order", () => {
    expect(parseNote("[[A]], [[B|b]] and ![[C]]").links.map((l) => l.target)).toEqual(["A", "B", "C"]);
  });

  it("records the line each link is on", () => {
    expect(parseNote(md("[[A]]", "", "x [[B]]")).links.map((l) => l.line)).toEqual([1, 3]);
  });

  it("ignores empty brackets and links that span lines", () => {
    expect(parseNote(md("[[]] and [[  ]]", "[[Broken", "link]]")).links).toEqual([]);
  });

  it("keeps every occurrence, including repeats on the same line", () => {
    const links = parseNote(md("[[A]] [[A]]", "[[A]]")).links;
    expect(links.map((l) => l.line)).toEqual([1, 1, 2]);
  });

  it("finds links in front matter values (Obsidian treats them as links)", () => {
    const p = parseNote(md("---", 'appears_in: "[[A Scandal in Bohemia]]"', "---", "Body"));
    expect(p.links).toEqual([{ target: "A Scandal in Bohemia", embed: false, line: 2 }]);
  });
});

describe("code is not content", () => {
  it("ignores links and tags in ``` fenced code", () => {
    const p = parseNote(md("```", "[[Not a link]] #nottag", "```", "[[Real]] #real"));
    expect(p.links.map((l) => l.target)).toEqual(["Real"]);
    expect(p.tags).toEqual(["real"]);
  });

  it("ignores ~~~ fences and fences with an info string", () => {
    const p = parseNote(md("~~~md", "[[No]]", "~~~", "```ts", "[[No]]", "```", "[[Yes]]"));
    expect(p.links.map((l) => l.target)).toEqual(["Yes"]);
  });

  it("only closes a fence with the same character, at least as long", () => {
    const p = parseNote(md("````", "```", "[[Still code]]", "````", "[[Yes]]"));
    expect(p.links.map((l) => l.target)).toEqual(["Yes"]);
    expect(parseNote(md("```", "~~~", "[[Still code]]", "```", "[[Yes]]")).links.map((l) => l.target)).toEqual([
      "Yes",
    ]);
  });

  it("treats an unclosed fence as code to the end of the note", () => {
    expect(parseNote(md("[[Before]]", "```", "[[After]]")).links.map((l) => l.target)).toEqual(["Before"]);
  });

  it("reports fenced code blocks by line range, fences included", () => {
    expect(parseNote(md("text", "```", "code", "", "more", "```", "~~~", "open to end")).codeBlocks).toEqual([
      { startLine: 2, endLine: 6 },
      { startLine: 7, endLine: 8 },
    ]);
  });

  it("allows up to three spaces of indentation on a fence", () => {
    expect(parseNote(md("   ```", "[[No]]", "   ```", "[[Yes]]")).links.map((l) => l.target)).toEqual(["Yes"]);
  });

  it("ignores links and tags in `inline code`", () => {
    const p = parseNote("Write `[[Irene Adler]]` or `#tag`, like [[Real]] #real");
    expect(p.links.map((l) => l.target)).toEqual(["Real"]);
    expect(p.tags).toEqual(["real"]);
  });

  it("handles double-backtick spans that contain a single backtick", () => {
    const p = parseNote("``a ` [[No]] `` then [[Yes]]");
    expect(p.links.map((l) => l.target)).toEqual(["Yes"]);
  });

  it("treats an unmatched backtick as a literal character", () => {
    expect(parseNote("It`s [[Yes]]").links.map((l) => l.target)).toEqual(["Yes"]);
  });
});

describe("inline tags", () => {
  it("finds simple and nested tags with their line", () => {
    expect(parseNote(md("#theme", "Mixed #role/villain text")).inlineTags).toEqual([
      { tag: "theme", line: 1 },
      { tag: "role/villain", line: 2 },
    ]);
  });

  it("allows -, _ and letters from any script", () => {
    expect(parseNote("#to-read #snake_case #café").inlineTags.map((t) => t.tag)).toEqual([
      "to-read",
      "snake_case",
      "café",
    ]);
  });

  it("rejects all-digit tags but accepts digits with letters", () => {
    expect(parseNote("Issue #123 and #2024-goals").inlineTags.map((t) => t.tag)).toEqual(["2024-goals"]);
  });

  it("needs whitespace or line start before #, so URLs and words don't count", () => {
    expect(parseNote("see https://x.com/page#frag and C# and a#b").inlineTags).toEqual([]);
  });

  it("stops at punctuation", () => {
    expect(parseNote("Done (#tag), #other. #last!").inlineTags.map((t) => t.tag)).toEqual(["other", "last"]);
  });

  it("finds tags in heading text but not the heading marker", () => {
    const p = parseNote("## Reading list #to-read");
    expect(p.inlineTags).toEqual([{ tag: "to-read", line: 1 }]);
    expect(p.headings[0].text).toBe("Reading list #to-read");
  });

  it("ignores the # inside a wikilink", () => {
    expect(parseNote("[[Note #withspace]] [[A# b]]").inlineTags).toEqual([]);
  });

  it("drops a trailing slash from a nested tag", () => {
    expect(parseNote("#role/").inlineTags.map((t) => t.tag)).toEqual(["role"]);
  });

  it("ignores a lone #", () => {
    expect(parseNote("a # b").inlineTags).toEqual([]);
  });
});

describe("the sample vault", () => {
  const root = path.join(process.cwd(), "sample-vault");

  it("parses every note without throwing or YAML errors", async () => {
    const files = await listMarkdownFiles(root);
    expect(files.length).toBeGreaterThan(40);
    for (const f of files) {
      const p = parseNote(await readFile(f, "utf8"));
      expect(p.frontMatterError, f).toBeUndefined();
      expect(p.headings.length, f).toBeGreaterThan(0);
    }
  });

  it("finds the embed in The Adventure of the Speckled Band", async () => {
    const p = parseNote(await readFile(path.join(root, "Stories/The Adventure of the Speckled Band.md"), "utf8"));
    expect(p.links.filter((l) => l.embed)).toEqual([
      expect.objectContaining({ target: "Stoke Moran", heading: "What Holmes finds in Julia's old room" }),
    ]);
  });

  it("skips the code examples in Vault Conventions", async () => {
    const p = parseNote(await readFile(path.join(root, "Vault Conventions.md"), "utf8"));
    expect(p.links.map((l) => l.target).sort()).toEqual(["Neville St. Clair", "The Strand Magazine"]);
    expect(p.tags).toEqual(["meta"]);
  });
});

describe("attachment links", () => {
  it("recognises images, PDFs, audio and video by extension, in any case", () => {
    for (const t of ["Pasted image 20241102.png", "files/Report.PDF", "voice memo.m4a", "a/b/clip.MP4", "Board.canvas"]) {
      expect(isAttachment(t)).toBe(true);
    }
  });

  it("leaves note names with dots alone", () => {
    for (const t of ["Dr. Roylott", "Note.md", "v0.5 plan", "Mr. Holmes.v2", ".png", "folder.png/Note", ""]) {
      expect(isAttachment(t)).toBe(false);
    }
  });

  it("marks embedded and linked attachments, keeping headings like #page=2", () => {
    expect(parseNote("![[whiteboard.png]] and [[Report.pdf#page=2|the report]] and [[Irene Adler]]").links).toEqual([
      { target: "whiteboard.png", embed: true, attachment: true, line: 1 },
      { target: "Report.pdf", heading: "page=2", alias: "the report", embed: false, attachment: true, line: 1 },
      { target: "Irene Adler", embed: false, line: 1 },
    ]);
  });
});

describe("extra tag fields", () => {
  const note = ["---", "tags: [speech]", "topics: [space, science-technology]", "tone: hopeful", "---", "# Rice", "#moon"].join("\n");

  it("counts only tags (and inline #tags) by default, as Obsidian does", () => {
    expect(parseNote(note).tags).toEqual(["speech", "moon"]);
  });

  it("adds the values of the vault's extra tag fields", () => {
    const parsed = parseNote(note, { tagFields: ["topics", "tone", "audience"] });
    expect(parsed.frontMatterTags).toEqual(["speech", "space", "science-technology", "hopeful"]);
    expect(parsed.tags).toEqual(["speech", "space", "science-technology", "hopeful", "moon"]);
  });
});
