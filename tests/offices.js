'use strict';

// Office matching, measured. The rule: the app either picks the right office or asks.
// It never puts a wrong one in a parcel.
//
//   node tests/offices.js            (-v lists every message where it asks)
//
// 1. Every office of a real-sized Sofia list and of a few other towns, written the way
//    sellers paste orders (name, phone, office, amount, and a note under it that also
//    holds street and town names).
// 2. Hand-written hard messages, each with the office it means, or that the app must ask.
// 3. The same through a paste of many parcels, the search box, and the time it takes on
//    a list the size of Econt's.
//
// All people and phones are made up.

const path = require('path');
const M = require(path.join(__dirname, '..', 'public/core/match.js'));
const { productionOffices } = require('./fixtures/offices');
const { sofiaOffices, townOffices } = require('./fixtures/sofia');

const verbose = process.argv.includes('-v');
const started = Date.now();
const results = [];
const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra && (!cond || verbose) ? ' :: ' + extra : ''));

const SOFIA = sofiaOffices(), TOWNS = townOffices();
const OTHER = productionOffices().map(M.trimOffice).filter((o) => o.address.city.name !== 'София' && !TOWNS.some((t) => t.name === o.name));
const ALL = SOFIA.concat(OTHER, TOWNS);
const city = (o) => o.address.city.name;
const hub = (o) => /^ЛЛЦ/.test(o.name);   // a sorting centre, closed to customers: never offered
const inTown = (c) => ALL.filter((o) => city(o) === c && !hub(o)).length;
const load = async () => ALL;
const read = (text, lang) => M.parseSingle(text, { lang: lang || 'bg', loadOffices: load });
const top = (r, n) => (r.candidates || []).slice(0, n || 3).map((c) => c.name + ':' + c.score).join(', ');

// ---------- 1. every office, in the seller's usual line ----------
const NOTE = '\n119 купени в България, Частно Лице', NOTE2 = '\n119 купени в България, pp.285', NOTE3 = ' Ако днес не е тръгнал.';
const PEOPLE = ['Иван Петров', 'Мария Иванова', 'Никола Георгиев', 'Елена Тодорова'];
const line = (off, i, tail) => `${PEOPLE[i % 4]}, 08881${String(10000 + i).slice(-5)}, ${off}, НП 110 €, преглед${tail || ''}`;
const cases = [];   // [kind, code it means (null = no office in it: must ask), text]
let n = 0;
for (const o of SOFIA) {
  const own = o.name.replace(/^София\s*-?\s*/, ''), street = o.address.street, num = (o.address.fullAddress.match(/№(\S+)/) || [])[1];
  if (!own) continue;   // the office called just "София"
  n++;
  cases.push(['by name', o.code, line('Еконт ' + o.name, n)]);
  cases.push(['by name, note below', o.code, line('Еконт ' + o.name, n, NOTE)]);
  cases.push(['town after the office', o.code, line('Еконт ' + own + ', София', n, NOTE2)]);
  cases.push(['town, then office', o.code, line('София, офис ' + own, n, NOTE3)]);
  cases.push(['small letters', o.code, line('еконт ' + o.name.toLowerCase(), n)]);
  if (street && num && num !== '0' && !/ - кв\./.test(street)) {
    cases.push(['by street and number', o.code, line('Еконт София ' + street + ' ' + num, n, NOTE)]);
    cases.push(['by street without "ул."', o.code, line('Еконт София ' + street.replace(/^(ул|бул)\.\s*/, '') + ' ' + num, n, NOTE)]);
  }
}
for (const o of OTHER.concat(TOWNS)) if (!hub(o)) {
  n++;
  cases.push(['other towns, note below', o.code, line('Еконт ' + o.name, n, NOTE)]);
  if (inTown(city(o)) === 1) {
    cases.push(['town with one office', o.code, line('Еконт ' + city(o), n, NOTE)]);
    cases.push(['town with one office, no "Еконт"', o.code, line(city(o), n, NOTE2)]);
    cases.push(['town with one office, small letters', o.code, line('еконт ' + city(o).toLowerCase(), n, NOTE)]);
  }
}
for (const c of new Set(ALL.map(city))) if (inTown(c) > 1) {
  n++;
  cases.push(['only the town', null, line('Еконт ' + c, n, NOTE)]);
  cases.push(['only the town, no "Еконт"', null, line(c, n, NOTE2)]);
}

// ---------- 2. hard messages ----------
// The office's name = the app must be sure of it. '?' = it must ask. '?X' = it must ask
// and offer X among the first three. '-' = nothing to offer.
const N = 'Иван Петров 0888123456';
const HARD = [
  // Words of the order or the note that are also offices, streets and towns.
  ['?', `Искам тениска Левски до офис на Еконт София. ${N}`],
  ['?', `Тениска Левски размер М\n${N} Еконт София`],
  ['?', `книга Христо Ботев, ${N}, Еконт Варна`],
  ['?', `${N}, Еконт София, искам тениска Левски`],
  ['?', `Звънете на Васил, ${N}, Еконт София`],
  ['?', `${N} Еконт София, Васил ще я вземе`],
  ['?', `${N}, Еконт София, за Васил`],
  ['?', `Тениска ЦСКА София, ${N}, Еконт Плевен`],
  ['Лом', `Тениска ЦСКА София, ${N}, Еконт Лом`],
  ['?', `Продавам лом и котел. ${N}, Еконт София`],
  ['?', `${N}, Еконт София, преглед, доставка до 15 септември`],
  ['?', `Книга на Елин Пелин, ${N}, Еконт Варна`],
  ['-', `${N}, ще се чуем`],
  // The seller's own line.
  ['Смолян Устово', `* ${N} (Пешо), Еконт Смолян Устово, НП 100, преглед. Ако днес не е тръгнал.`],
  ['Радомир', `${N}, Еконт Радомир, НП 110 €, преглед и тест\n119 купени в България, Частно Лице`],
  ['София Цар Симеон', `${N}, Еконт София Цар Симеон 133, НП 110 €, преглед\n119 купени в България, pp.285`],
  // Offices that differ by a number or a letter.
  ['София Младост 4', `${N} Еконт в Младост 4, София`],
  ['София Младост 4', `${N}, гр.София,жк.Младост 4,офис Еконт`],
  ['София Младост 1А Пътеките', 'добър ден може ли до офис на еконт в софия младост 1а пътеките мария иванова 0888123456 благодаря'],
  ['София Люлин 5', `${N} София-Люлин 5`],
  ['София Овча купел', `${N} Еконт София Овча купел 1`],
  ['?София Дружба Илия Бешков', `${N}, Еконт София Дружба 2`],
  ['?', `${N}, Еконт София жк Дружба`],
  ['?', `${N}, Еконт Стамболийски, София`],
  ['София Стамболийски - бул. Ал. Стамболийски 87', `${N}, Еконт София Стамболийски 87`],
  ['?', `${N}, Еконт България`],
  ['?', `${N}, Еконт Русе, бул. България`],
  ['Пловдив Бул. България', `${N}, Еконт Пловдив, бул. България 134`],
  ['Пловдив Бул. България', `${N}, Еконт Пловдив бул. България`],
  // Not enough said.
  ['?', `${N}, Еконт София Център`],
  ['?', `${N}, Еконт София мол`],
  ['?', `${N}, Еконт София гара`],
  ['?', `Еконт София парк ${N}`],
  ['?', `${N}, Еконт София до Кауфланд`],
  ['?', `${N}, Еконт София, най-близкия офис до Сердика`],
  ['?', `${N}, Еконт София Бояна`],
  ['?', `${N}, Еконт Хладилника, София`],
  ['?', `${N} Еконт Чайка или Владиславово, Варна`],
  ['?', `${N} София 1000 лв`],
  ['?', `${N} Варна 9000`],
  ['-', `${N}, София, Еконт. Адресът ми е ул. Любляна`],
  // Every order of town, office and "Еконт".
  ['София Цариградско шосе', `${N} еконт софия на цариградско шосе`],
  ['София Красно село', `${N} София Красно село 45 лв`],
  ['София Редута', `${N} до офис на еконт в кв. Редута, София`],
  ['София Бизнес Парк', `${N} Еконт Бизнес парк София`],
  ['София Хиподрума', `${N} Еконт до Билла, Хиподрума София`],
  ['София Дианабад', `${N} Еконт София (Дианабад)`],
  ['Пловдив Кършияка', `Здравейте, офиса е Еконт Пловдив - Кършияка. ${N}`],
  ['София Лъвов мост', `${N}, Еконт на Лъвов мост в София`],
  ['София Орлов мост', `${N}, софия, орлов мост, еконт`],
  ['Варна Чайка', `${N}\nВарна\nЧайка`],
  ['Плевен Дружба', `${N}, Плевен, жк Дружба, офис Еконт`],
  ['София Свобода', `${N} Еконт София, Свобода`],
  ['София Студентски град', `${N} еконт студентски град, софия`],
  ['Бургас Братя Миладинови', `${N} Бургас, ж.к. Братя Миладинови, Еконт`],
  ['София Лагера', `Лагера, София. ${N}`],
  ['София Западен парк', `${N} Западен парк София еконт`],
  ['София Гара Искър', `${N}, Еконт Гара Искър, София`],
  ['София Толстой', `${N}, Еконт Толстой София`],
  // Towns: one office, short forms, a town that is also a word or a street.
  ['Троян', `${N}, Еконт Троян, ул. Васил Левски 253`],
  ['Лом', `${N} до офис в Лом`],
  ['Елин Пелин', `${N}, Еконт Елин Пелин`],
  ['?Левски', `${N}, Еконт Левски`],
  ['Велико Търново Картала', `${N} Еконт В. Търново Картала`],
  ['Велико Търново Картала', `${N} Еконт Търново, Картала`],
  ['Горна Оряховица', `${N} Г. Оряховица`],
  // Latin letters, and typing slips (a slip in the town: the app asks).
  ['София Младост 4', 'Econt Sofia Mladost 4, Ivan Petrov 0888123456'],
  ['Пловдив Тракия', 'Ivan Petrov 0888123456 Ekont Plovdiv Trakia'],
  ['Варна Чайка', 'Ivan Petrov 0888123456 ofis Varna Chaika'],
  ['?Пловдив Тракия', `${N} Еконт Пловидв Тракия`],
  ['?Бургас Лазур', `${N} Еконт Бургаз Лазур`],
  // Automats.
  ['?', `${N}, автомат на Еконт във Варна`],
  ['Еконтомат Варна Лидл', `${N}, Еконтомат Варна Лидл`],
];

(async () => {
  // 1
  const kinds = new Map(), wrong = [], hidden = [], asks = [];
  for (const [kind, code, text] of cases) {
    const r = await read(text), k = kinds.get(kind) || kinds.set(kind, { n: 0, right: 0 }).get(kind);
    k.n++;
    const said = r.sure ? r.candidates[0].code : null;
    if (said === code) { k.right++; if (code) continue; }
    if (r.sure && said !== code) wrong.push(text.split('\n')[0] + ' -> ' + r.candidates[0].name);
    if (!r.sure && code) {
      asks.push(text.split('\n')[0] + ' -> ' + top(r));
      if (!r.candidates.some((c) => c.code === code)) hidden.push(text.split('\n')[0]);
    }
    // Only the town was named: the list is every office there.
    if (!code && !(r.town && r.candidates.length === inTown(r.town))) wrong.push('town list: ' + text.split('\n')[0] + ' -> ' + r.town + ' ' + r.candidates.length);
  }
  const total = cases.length, right = [...kinds.values()].reduce((a, k) => a + k.right, 0);
  ok(`never a wrong office (${total} messages)`, wrong.length === 0, wrong.slice(0, 5).join(' | '));
  ok(`the right one picked in ${right} of ${total}, at least 96%`, right >= total * 0.96, asks.slice(0, 5).join(' | '));
  ok('when it asks, the right office is in the list', !hidden.length, hidden.join(' | '));
  for (const [kind, k] of kinds) ok(`${kind}: ${k.right} of ${k.n}`, k.right >= k.n * 0.88);

  // 2
  let bad = 0;
  for (const [want, text] of HARD) {
    const r = await read(text);
    const got = r.sure ? r.candidates[0].name : (r.candidates || []).length ? '?' : '-';
    const fine = want === got || (want[0] === '?' && got === '?' && (want === '?' || r.candidates.slice(0, 3).some((c) => c.name === want.slice(1))));
    if (!fine) { bad++; ok('hard: ' + JSON.stringify(text).slice(0, 110), false, 'want ' + want + ', got ' + got + ' (' + top(r) + ')'); }
  }
  ok(`hard messages (${HARD.length - bad} of ${HARD.length})`, !bad);

  // 3. A paste of many: the sure offices are put in, the others ask and say what they know.
  const paste = [
    'Иван Петров, 0888100001, Еконт София Цар Симеон 133, НП 110 €, преглед\n119 купени в България, pp.285',
    'Мария Иванова, 0888100002, Еконт София, НП 50 €\n119 купени в България, Частно Лице',
    'Никола Георгиев, 0888100003, Еконт София жк Дружба, НП 20 €',
    'Елена Тодорова, 0888100004, Еконт Радомир, НП 110 €, преглед и тест',
  ].join('\n\n');
  const b = await M.parseBatch(paste, { lang: 'bg', loadOffices: load, verify: async () => true });
  const row = b.rows.map((r) => (r.candidates.length ? r.candidates[0].name : r.town ? 'town ' + r.town + ' ' + r.suggestions.length : r.ambiguous ? 'asks' : 'none'));
  ok('a paste of four', row.join(' | ') === `София Цар Симеон | town София ${inTown('София')} | asks | Радомир`, row.join(' | '));

  // The search box: what is typed is read the same way, half-typed words are finished.
  const find = (q) => { const r = M.searchOffices(q, ALL); return (r.sure ? '=' : '') + (r.town ? '[' + r.town + '] ' : '') + (r.candidates[0] ? r.candidates[0].name : '-'); };
  for (const [q, want] of [['софия младост 4', '=София Младост 4'], ['цар симеон 133', '=София Цар Симеон'], ['цариг', /^София Цариградск/], ['пловд', /^\[Пловдив\]/], ['9000 чайка', '=Варна Чайка'],
    ['Sofia Lyulin', 'София Люлин'], ['люлин 5', '=София Люлин 5'], ['радомир', '=Радомир'], ['дружба', /Дружба/], ['', '-'], ['xyz', '-'], ['до', '-']]) {
    const got = find(q); ok('search "' + q + '"', want instanceof RegExp ? want.test(got) : got === want, got);
  }
  ok('search by the town lists all its offices', M.searchOffices('Варна', ALL).candidates.length === inTown('Варна') && M.searchOffices('1000', ALL).candidates.length === inTown('София'));

  // An odd list never breaks a message: no address, no name, no town, the same office twice.
  const odd = [null, {}, { code: '1' }, { code: '2', name: 'Варна Чайка' }, { code: '3', name: null, address: null }, { code: '4', name: 'Х', address: { city: { name: null } } }, ALL[0], ALL[0]].concat(ALL.slice(0, 5));
  let threw = ''; for (const [, text] of HARD) for (const l of [odd, []]) try { M.findOffice(text, l); M.searchOffices(text, l); } catch (e) { threw = e.message; }
  ok('odd office lists do not throw', !threw, threw);

  // Time, on a list the size of Econt's (about 1 700 offices). A phone is some ten times slower.
  const big = [], names = ['Плевен', 'Русе', 'Сливен', 'Ямбол', 'Видин', 'Враца', 'Шумен', 'Перник', 'Хасково', 'Добрич'];
  for (let k = 0; k < 11; k++) for (const o of ALL) big.push(Object.assign({}, o, { code: k + '-' + o.code, address: Object.assign({}, o.address, { city: k ? { name: names[k % 10] + (k > 9 ? ' нов' : ''), postCode: String(1000 + k) } : o.address.city }) }));
  const ms = (fn) => { const t = process.hrtime.bigint(); for (let i = 0; i < 100; i++) fn(i); return Number(process.hrtime.bigint() - t) / 1e6; };
  const t1 = ms((i) => M.findOffice('Еконт София Цар Симеон 133, преглед\n' + i + ' купени в България', big));
  const t2 = ms((i) => M.findOffice('офис Чайка ' + i + ', моля обадете се преди доставка', big));
  ok(`100 messages against ${big.length} offices: ${Math.round(t1)} ms with a town, ${Math.round(t2)} ms without`, t1 < 1500 && t2 < 4000);

  if (verbose) { console.log('asks:'); asks.forEach((a) => console.log('  ' + a)); }
  console.log(results.join('\n'));
  const fail = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('RESULT suite=offices runtime=node pass=' + (results.length - fail) + ' fail=' + fail + ' secs=' + Math.round((Date.now() - started) / 1000));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error('CRASH', e); process.exit(1); });
