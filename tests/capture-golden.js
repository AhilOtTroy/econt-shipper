'use strict';

// Saves the answers that tests/parser-golden.js and tests/e2e/moved.js compare with:
// every message in tests/golden/inputs.json, read by the parser and the office finder
// as they are now, against the office fixture.
//
//   node tests/capture-golden.js            (writes tests/golden/*.json)
//
// Run it only after a change that is meant to change answers, and read the git diff of
// tests/golden before committing it: each changed line is a message the app now reads
// differently. The first set was captured from the old server (commit 724526c), so
// whatever has not changed since still answers as that server did.

const fs = require('fs');
const path = require('path');
const { answers } = require('./golden/answers');

const GOLDEN = path.join(__dirname, 'golden');
const lines = (entries) => '[\n' + entries.map((e) => JSON.stringify(e)).join(',\n') + '\n]\n';

(async () => {
  const now = await answers();
  for (const [file, entries] of Object.entries(now)) {
    const at = path.join(GOLDEN, file);
    const old = fs.existsSync(at) ? JSON.parse(fs.readFileSync(at, 'utf8')) : [];
    const changed = entries.filter((e, i) => JSON.stringify(e) !== JSON.stringify(old[i])).length;
    fs.writeFileSync(at, lines(entries));
    console.log(file.padEnd(22), entries.length + ' answers,', changed, 'changed');
  }
})().catch((e) => { console.error(e); process.exit(1); });
