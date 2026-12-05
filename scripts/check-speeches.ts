// Checks every speech in the speech library against docs/SPEECH_RULES.md and lists the files that break a rule.
//   npm run check:speeches                 (checks speech-library/)
//   npm run check:speeches -- some/folder
// Exits with 1 if any file breaks a rule, so it can gate a commit or CI.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { checkSpeech } from "../src/lib/speeches/rules";

const folder = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "speech-library";
const files = readdirSync(folder)
  .filter((f) => !f.startsWith("."))
  .sort();

let bad = 0;
for (const file of files) {
  const problems = checkSpeech(file, readFileSync(path.join(folder, file), "utf8"));
  if (problems.length === 0) continue;
  bad++;
  console.log(`\n${file}`);
  for (const p of problems) console.log(`  ${p.rule}  ${p.message}`);
}

console.log(`\nChecked ${files.length} files in ${folder}/: ${files.length - bad} follow the rules, ${bad} don't.`);
process.exitCode = bad ? 1 : 0;
