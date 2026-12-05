import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUDIENCES, EVENT_TYPES, SPEAKERS, TONES, TOPICS, checkSpeech, isIsoDate } from "./rules";

const GOOD_NAME = "1962-09-12_kennedy_rice-university-space-effort.md";
const GOOD = `---
title: "Address at Rice University"
date: 1962-09-12
speaker: John F. Kennedy
event_type: remarks
audience: university
topics: [space, science-technology]
tone: hopeful
source: https://www.govinfo.gov/app/details/PPP-1962-book1
source_text: https://www.govinfo.gov/content/pkg/PPP-1962-book1/pdf/PPP-1962-book1.pdf#page=728
text_origin: scanned-ocr
retrieved: 2026-12-04
---

# Address at Rice University

${"We choose to go to the moon in this decade and do the other things. ".repeat(10)}
`;

const rules = (name: string, content: string) => checkSpeech(name, content).map((p) => p.rule);

describe("speech rules", () => {
  it("accepts a file that follows every rule", () => {
    expect(checkSpeech(GOOD_NAME, GOOD)).toEqual([]);
  });

  it("catches bad file names", () => {
    expect(rules("Kennedy Rice Speech.md", GOOD)).toContain("N1");
    expect(rules("1962-09-12_jfk_rice.md", GOOD)).toContain("N3");
    expect(rules("1962-09-12_constructor_rice.md", GOOD)).toContain("N3");
    expect(rules("1962-09-13_kennedy_rice.md", GOOD)).toContain("N2");
    expect(rules("1962-02-30_kennedy_rice.md", GOOD.replace("1962-09-12", "1962-02-30"))).toContain("N2");
  });

  it("catches a speaker name that doesn't match the file name", () => {
    expect(rules(GOOD_NAME, GOOD.replace("John F. Kennedy", "JFK"))).toEqual(["N3"]);
  });

  it("catches missing, unknown and misspelled fields", () => {
    expect(rules(GOOD_NAME, GOOD.replace("tone: hopeful\n", ""))).toEqual(["F2"]);
    expect(rules(GOOD_NAME, GOOD.replace("topics:", "topic:"))).toEqual(["F2", "F2"]);
  });

  it("only allows tags from the lists", () => {
    expect(rules(GOOD_NAME, GOOD.replace("tone: hopeful", "tone: Hopeful"))).toEqual(["F4"]);
    expect(rules(GOOD_NAME, GOOD.replace("audience: university", "audience: students"))).toEqual(["F4"]);
    expect(rules(GOOD_NAME, GOOD.replace("science-technology", "NASA"))).toEqual(["F5"]);
    expect(rules(GOOD_NAME, GOOD.replace("[space, science-technology]", "[]"))).toEqual(["F5"]);
    expect(rules(GOOD_NAME, GOOD.replace("[space, science-technology]", "[space, economy, energy, faith]"))).toEqual(["F5"]);
    expect(rules(GOOD_NAME, GOOD.replace("[space, science-technology]", "[space, space]"))).toEqual(["F5"]);
  });

  it("checks sources and the body", () => {
    expect(rules(GOOD_NAME, GOOD.replace("source: https://www.govinfo.gov", "source: https://example.com"))).toEqual(["F6"]);
    expect(rules(GOOD_NAME, GOOD.replace("# Address at Rice University\n", "Rice speech\n"))).toEqual(["B1"]);
    expect(rules(GOOD_NAME, GOOD.replace("this decade", "this decade [Laughter]"))).toEqual(["B2"]);
    expect(rules(GOOD_NAME, GOOD.replace("this decade", "this decade-- --and"))).toEqual(["B2"]);
    expect(rules(GOOD_NAME, GOOD.replace("this decade", "this decade—and"))).toEqual([]);
    expect(rules(GOOD_NAME, GOOD.replace(/We choose[\s\S]*$/, "Too short.\n"))).toEqual(["B3"]);
  });

  it("reports invalid YAML instead of crashing", () => {
    expect(rules(GOOD_NAME, GOOD.replace("tone: hopeful", "tone: [hopeful"))).toEqual(["F1"]);
    expect(rules(GOOD_NAME, "# No front matter\n")).toEqual(["F1"]);
  });

  it("knows real dates", () => {
    expect(isIsoDate("2016-02-29")).toBe(true);
    expect(isIsoDate("2015-02-29")).toBe(false);
    expect(isIsoDate("9/12/1962")).toBe(false);
  });

  it("lists every allowed value in docs/SPEECH_RULES.md", () => {
    const doc = readFileSync("docs/SPEECH_RULES.md", "utf8");
    for (const v of [...EVENT_TYPES, ...AUDIENCES, ...TONES, ...TOPICS, ...Object.keys(SPEAKERS)]) {
      expect(doc, `docs/SPEECH_RULES.md should list \`${v}\``).toContain(`\`${v}\``);
    }
    for (const name of Object.values(SPEAKERS)) expect(doc).toContain(name);
  });

  it("passes for every speech in the library", () => {
    for (const f of readdirSync("speech-library")) {
      expect(checkSpeech(f, readFileSync(`speech-library/${f}`, "utf8")), f).toEqual([]);
    }
  });
});
