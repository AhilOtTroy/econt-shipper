'use strict';

// Golden test: the parser and the office finder (public/core/parser.js,
// public/core/match.js) must give exactly the saved answers in tests/golden/*.json.
// Any drift fails here, loudly, with the first difference. After a change that is meant
// to change answers: node tests/capture-golden.js, then read the git diff.
//
//   node tests/parser-golden.js

const path = require('path');
const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'public/core/parser.js'));
const M = require(path.join(ROOT, 'public/core/match.js'));
const T = require(path.join(ROOT, 'public/core/track.js'));
const { productionOffices, demoOffices } = require('./fixtures/offices');
const { edgeCases } = require('./golden/edge-cases');
const A = require('./golden/answers');
const G = (f) => require(path.join(__dirname, 'golden', f));

const results = [];
const started = Date.now();
const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
const json = A.json;

// First difference between two JSON values, as "path: expected vs got".
function diff(a, b, at) {
  at = at || '$';
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return at + ': expected ' + JSON.stringify(a) + ' got ' + JSON.stringify(b);
  if (Array.isArray(a) !== Array.isArray(b)) return at + ': array vs object';
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) { const d = diff(a[k], b[k], at + (Array.isArray(a) ? '[' + k + ']' : '.' + k)); if (d) return d; }
  return null;
}

function group(name, items, fn) {
  let pass = 0, firstFail = null;
  for (const it of items) {
    const d = fn(it);
    if (!d) pass++;
    else if (!firstFail) firstFail = d;
  }
  ok(name + ' (' + pass + '/' + items.length + ')', pass === items.length, firstFail || '');
}

async function groupAsync(name, items, fn) {
  let pass = 0, firstFail = null;
  for (const it of items) {
    const d = await fn(it);
    if (!d) pass++;
    else if (!firstFail) firstFail = d;
  }
  ok(name + ' (' + pass + '/' + items.length + ')', pass === items.length, firstFail || '');
}

(async () => {
  const PROD = productionOffices().map(M.trimOffice);
  const DEMO = demoOffices().map(M.trimOffice);
  // The office list the browser keeps comes back from localStorage as JSON.
  const PROD_JSON = json(PROD);

  // 1. Parser functions.
  const parser = G('parser.json');
  const read = new Map(parser.map((g) => [g, A.parserAnswer(g)]));
  for (const k of ['parseMessage', 'parseClean', 'stripNoise', 'splitBatch', 'splitParsed']) {
    group('parser: ' + k, parser, (g) => { const d = diff(g[k], read.get(g)[k]); return d && g.text.slice(0, 60) + ' -> ' + d; });
  }
  group('parser: namedParcelCount/countPhones/findWaybill/phoneIndexOf', parser, (g) => ['namedParcelCount', 'countPhones', 'findWaybill', 'phoneIndexOf'].map((k) => diff(g[k], read.get(g)[k])).find(Boolean));
  const kinds = parser.reduce((a, g) => { a[g.kind] = (a[g.kind] || 0) + 1; return a; }, {});
  ok('golden set has 300+ messages', parser.length >= 300, JSON.stringify(kinds));

  // 2. One message (parseSingle), 3. a paste of many (parseBatch): the fields read and
  // the offices found. Every fourth again with the office list read back from
  // localStorage (JSON), as the browser keeps it.
  const load = (list) => async () => list;
  const said = (g, got) => { const d = diff(g.response, got); return d && g.text.slice(0, 60) + ' -> ' + d; };
  await groupAsync('parseSingle == saved', G('server-parse.json'), async (g) => said(g, await A.single(g, PROD)));
  await groupAsync('parseSingle == saved (list from JSON)', G('server-parse.json').filter((g, i) => i % 4 === 0), async (g) => said(g, await A.single(g, PROD_JSON)));
  await groupAsync('parseBatch == saved', G('server-batch.json'), async (g) => said(g, await A.batch(g, PROD)));
  await groupAsync('parseBatch == saved (list from JSON, row yields)', G('server-batch.json').filter((g, i) => i % 4 === 1), async (g) => said(g, await A.batch(g, PROD_JSON, { verify: async () => null, yieldRow: () => new Promise((r) => setImmediate(r)) })));

  // 4. The office search box.
  group('searchOffices == saved', G('server-offices.json'), (g) => { const d = diff(g.response, A.search(g.q, PROD)); return d && g.q.slice(0, 40) + ' -> ' + d; });

  // 4b. Tracking: Econt's reply, read in the browser now, gives what /api/track
  // answered when the relay read it (tests/golden/track.json).
  group('trackReply == old /api/track', G('track.json').cases, (c) => { const d = diff(c.response, T.trackReply(json(c.raw), c.lang)); return d && c.name + ' (' + c.lang + ') -> ' + d; });

  // 5. Edge cases: limits, wrong/missing login, failing office list, demo list.
  const golden = new Map(G('server-edge.json').map((e) => [e.name, e.response]));
  await groupAsync('edge cases == saved', edgeCases(), async (c) => { const d = diff(golden.get(c.name), await A.edge(c, PROD, DEMO)); return d && c.name + ' -> ' + d; });

  // 6. Behaviour the golden files cannot show.
  // A transient failure (the app's server not reachable) fails the read as the old
  // route did, instead of opening the editor with an office error.
  const transient = Object.assign(new Error('Сървърът се събужда.'), { transient: true });
  const t1 = await M.parseSingle('Мария Петрова 0888123456 Пловдив офис Център', { lang: 'bg', loadOffices: async () => { throw transient; } });
  ok('transient office failure fails the single read', t1.ok === false && t1.transient === true && t1.error === transient.message, JSON.stringify(t1));
  const t2 = await M.parseBatch('Петър Колев 0888777666 Варна офис Чайка\n\nАна Димитрова 0899555444 Пловдив офис Център', { lang: 'bg', loadOffices: async () => { throw transient; } });
  ok('transient office failure fails the batch read', t2.ok === false && t2.transient === true, JSON.stringify(t2));
  const t3 = await M.parseSingle('Моля на адрес гр. София, ж.к. Люлин 5, бл. 512, ап. 45. Николай Георгиев 0898 765 432', { lang: 'bg', loadOffices: async () => { throw new Error('should not load'); } });
  ok('door delivery never loads offices', t3.ok === true && t3.parsed.deliveryType === 'door', JSON.stringify(t3).slice(0, 120));
  // A superseded batch stops between rows.
  let calls = 0;
  const t4 = await M.parseBatch(Array.from({ length: 10 }, (_, i) => 'Клиент ' + i + ' 0888' + String(100000 + i).slice(-6) + ' Варна Чайка').join('\n'), { lang: 'bg', loadOffices: load(PROD), alive: () => ++calls < 4 });
  ok('superseded batch stops early', t4.ok === false && t4.stale === true && calls === 4, JSON.stringify(t4) + ' calls=' + calls);
  // The time budget: rows after it get no office and the paste says so. Only the
  // time spent working on rows counts: 900 ms a row reaches 60 s after 67 rows.
  const rowsOf = (n) => Array.from({ length: n }, (_, i) => 'Клиент ' + i + ' 0888' + String(100000 + i).slice(-6) + ' Варна Чайка').join('\n');
  let clock = 0;
  const t5 = await M.parseBatch(rowsOf(70), { lang: 'en', loadOffices: load(PROD), now: () => (clock += 900) });
  ok('budget exceeded: later rows get no office + message', t5.ok && t5.officesError === M.MESSAGES.en.batch_slow && t5.rows[66].candidates.length > 0 && t5.rows[67].candidates.length === 0 && t5.rows[69].candidates.length === 0, t5.officesError);
  // A page put to sleep mid-read (phone screen locked, app switched, hidden tab):
  // the clock jumps while the read waits between rows. Before, a 30 s wall clock
  // then left every later row without an office; now nothing is lost.
  clock = 0;
  const t6 = await M.parseBatch(rowsOf(40), { lang: 'bg', loadOffices: load(PROD), now: () => clock, yieldRow: async () => { clock += 31000; } });
  ok('page asleep between rows: every row still matched', t6.ok && !t6.officesError && t6.rows.every((r) => r.candidates.length && r.candidates[0].code === t6.rows[0].candidates[0].code), t6.officesError);
  // ...or asleep in the middle of a row: that row counts at most ROW_MAX_MS.
  clock = 0; let nowCalls = 0;
  const t7 = await M.parseBatch(rowsOf(40), { lang: 'bg', loadOffices: load(PROD), now: () => { nowCalls++; if (nowCalls % 2 === 0) clock += 10 * 60 * 1000; return clock; } });
  ok('page asleep inside rows: every row still matched', t7.ok && !t7.officesError && t7.rows.every((r) => r.candidates.length), t7.officesError);
  ok('budget limits: 60 s of work, 1 s a row at most', M.LIMITS.BATCH_BUDGET_MS === 60000 && M.LIMITS.ROW_MAX_MS === 1000 && !('BATCH_WALL_MS' in M.LIMITS));
  // Root parser.js is the same module.
  ok('root parser.js re-exports public/core/parser.js', require(path.join(ROOT, 'parser.js')) === P);
  // The relay's messages for a wrong/missing login are word for word the browser's.
  try {
    const relay = require(path.join(ROOT, 'relay.js'));
    ok('login messages in step with relay.js', ['bg', 'en'].every((l) => relay.FRIENDLY.bad_login[l] === M.MESSAGES[l].bad_login && relay.FRIENDLY.missing_creds[l] === M.MESSAGES[l].missing_creds));
  } catch (e) { ok('login messages in step with relay.js', false, e.message); }
  // No dashes in user-facing messages.
  const dashy = Object.values(M.MESSAGES).flatMap((d) => Object.values(d)).filter((s) => /[–—]/.test(s));
  ok('no em/en dashes in core messages', !dashy.length, dashy.join(' | '));

  console.log(results.join('\n'));
  const fail = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('RESULT suite=parser-golden runtime=node pass=' + (results.length - fail) + ' fail=' + fail + ' secs=' + Math.round((Date.now() - started) / 1000));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error('CRASH', e); process.exit(1); });
