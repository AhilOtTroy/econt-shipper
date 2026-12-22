'use strict';

// What the parser and the office finder answer for every saved message, in the shape
// of the golden files: { 'parser.json': [...], ... }. Used to write them
// (tests/capture-golden.js) and to check them (tests/parser-golden.js).

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const P = require(path.join(ROOT, 'public/core/parser.js'));
const M = require(path.join(ROOT, 'public/core/match.js'));
const { productionOffices, demoOffices } = require('../fixtures/offices');
const { edgeCases } = require('./edge-cases');

// What a JSON file holds is what is compared.
const json = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));

const QUERIES = ['Тракия', 'пловдив', 'Варна', 'чайка', '1000', 'София Младост', 'Еконтомат', 'ЛЛЦ', 'Сарафово Бургас', 'Възрожденци', 'Орфей', '', 'xyz', 'бул. Васил Левски', 'Казанлък', '9000', 'Plovdiv', 'а'.repeat(500) + ' Чайка'];

function messages() {
  const inputs = require('./inputs.json');
  return inputs.single.map((text) => ({ kind: 'single', text })).concat(inputs.batch.map((text) => ({ kind: 'batch', text })));
}

function parserAnswer({ kind, text }) {
  return json({
    kind, text,
    parseMessage: P.parseMessage(text),
    parseClean: P.parseMessage(P.stripNoise(text)),
    stripNoise: P.stripNoise(text),
    splitBatch: P.splitBatch(text),
    splitParsed: P.splitBatch(text).map((c) => P.parseMessage(c)),
    namedParcelCount: P.namedParcelCount(text),
    countPhones: P.countPhones(text),
    findWaybill: P.findWaybill(text),
    phoneIndexOf: P.phoneIndexOf(text),
  });
}
const single = async (g, offices) => json(await M.parseSingle(g.text, { lang: g.lang, loadOffices: async () => offices }));
const batch = async (g, offices, more) => json(await M.parseBatch(g.text, Object.assign({ lang: g.lang, loadOffices: async () => offices, verify: async () => true }, more)));
const search = (q, offices) => json(Object.assign({ ok: true }, M.searchOffices(q, offices)));

// tests/golden/edge-cases.js: limits, a wrong or missing login, a list that fails, the demo list.
async function edge(c, prod, demo) {
  const msg = (k) => M.message(c.lang, k);
  const loadOffices = async () => {
    if (c.creds === 'missing') throw new Error(msg('missing_creds'));
    if (c.fault === 'offices502') throw new Error('Econt HTTP 502');
    return c.creds === 'demo' ? demo : prod;
  };
  const verify = async () => (c.creds === 'bad' ? false : c.creds === 'missing' ? null : true);
  return json(c.route === 'batch' ? await M.parseBatch(c.text, { lang: c.lang, loadOffices, verify }) : await M.parseSingle(c.text, { lang: c.lang, loadOffices }));
}

async function answers() {
  const prod = productionOffices().map(M.trimOffice), demo = demoOffices().map(M.trimOffice);
  const all = messages(), out = { 'parser.json': all.map(parserAnswer), 'server-parse.json': [], 'server-batch.json': [], 'server-offices.json': [], 'server-edge.json': [] };
  // Bulgarian for all, English for every fifth: the reading is the same, the error texts differ.
  for (let i = 0; i < all.length; i++) for (const lang of i % 5 === 0 ? ['bg', 'en'] : ['bg']) {
    const g = { text: all[i].text, lang };
    out['server-parse.json'].push(Object.assign({}, g, { response: await single(g, prod) }));
    out['server-batch.json'].push(Object.assign({}, g, { response: await batch(g, prod) }));
  }
  for (const q of QUERIES) out['server-offices.json'].push({ q, response: search(q, prod) });
  for (const c of edgeCases()) out['server-edge.json'].push({ name: c.name, response: await edge(c, prod, demo) });
  return out;
}

module.exports = { answers, parserAnswer, single, batch, search, edge, json };
