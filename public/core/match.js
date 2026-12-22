// Office matching and the "read this paste" steps that used to run on the server
// (/api/parse, /api/parse-batch, /api/offices). They run in the browser now, so the
// Cloudflare Worker never spends CPU on them; Node loads the same file for tests.
//
// Browser: a plain <script> after core/parser.js, sets window.EcontMatch.
// Node:    require('./public/core/match.js').
//
// parseSingle and parseBatch answer in the shape the old routes did, so the app
// around them needs no change; tests/parser-golden.js and tests/offices.js hold
// their answers. Where the server reached for Econt, they take an async
// loadOffices() (and verify() for the login check) from the caller.
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module && module.exports) module.exports = factory(require('./parser.js'));
  else root.EcontMatch = factory(root.EcontParser);
}(typeof self !== 'undefined' ? self : this, function (P) {
'use strict';

const { parseMessage, officeSource, isCustomerOffice, splitBatch, stripNoise, findWaybill, countPhones, namedParcelCount, phoneIndexOf, isCommonFirstName, isGiven } = P;

// Size limits, as the server had them: a paste that is too big is refused with a
// message, a very long row is parsed around its phone, a long search is cut to its
// two ends.
const LIMITS = {
  BATCH_MAX_TEXT: 80000,    // characters (100 parcels with chat noise fit easily)
  BATCH_MAX_ROWS: 100,
  // Matching time for one paste; later rows get no office. On the server this was
  // 10 s of server time (and 30 s of wall clock). It runs on the seller's device
  // now: only the time spent working counts (a page the phone or a hidden tab put
  // to sleep mid-read loses nothing), each row counts at most ROW_MAX_MS (a pause
  // inside a row is not work), and a phone gets the time a server needed many times over.
  BATCH_BUDGET_MS: 60000,
  ROW_MAX_MS: 1000,
  PARSE_MAX_TEXT: 20000,    // characters of a single message
  CHUNK_PARSE_MAX: 8000,    // characters of one batch row handed to the parser
  SEARCH_MAX: 200,          // characters of an office-search query
  SEARCH_LIST: 12,          // offices the search box offers
};
const { BATCH_MAX_TEXT, BATCH_MAX_ROWS, BATCH_BUDGET_MS, ROW_MAX_MS, PARSE_MAX_TEXT, CHUNK_PARSE_MAX, SEARCH_MAX, SEARCH_LIST } = LIMITS;

// The messages these steps can give, in the app's two languages (the same words
// the server used to send).
const MESSAGES = {
  bg: {
    missing_creds: 'Липсват данни за вход в Еконт.',
    bad_login: 'Грешен потребител или парола за Еконт. Използвайте същите данни, с които влизате в e-econt.com (главните и малките букви имат значение).',
    batch_too_long: 'Текстът е твърде дълъг за едно поставяне. Поставете пратките на части.',
    batch_too_many: 'Твърде много пратки в едно поставяне ({n}). Най-много {max} наведнъж. Постави ги на части.',
    parse_too_long: 'Текстът е твърде дълъг. Поставете само съобщението с данните за пратката.',
    multi_parcel: 'В текста има {n} пратки. Запишете телефоните като 0888 123 456, за да се отворят като списък, или ги поставете една по една.',
    batch_slow: 'офисът не е разпознат за част от редовете. Избери го ръчно.',
  },
  en: {
    missing_creds: 'Missing Econt credentials.',
    bad_login: 'Wrong Econt username or password. Use the same details you sign in to e-econt.com with (case-sensitive).',
    batch_too_long: 'That text is too long for one paste. Paste the parcels in parts.',
    batch_too_many: 'Too many parcels in one paste ({n}). At most {max} at a time. Paste them in parts.',
    parse_too_long: 'That text is too long. Paste just the message with the parcel details.',
    multi_parcel: 'This text holds {n} parcels. Write the phones as 0888 123 456 to open them as a list, or paste them one at a time.',
    batch_slow: 'the office was not recognised for some rows. Pick it by hand.',
  },
};
function message(lang, key, params) {
  return MESSAGES[lang === 'en' ? 'en' : 'bg'][key]
    .replace(/\{(\w+)\}/g, (m, k) => (params && params[k] != null ? String(params[k]) : m));
}

// Econt's office objects are large (working hours, phones, coordinates, ~4 MB
// for the whole list). Keep only what the office finder and the labels read.
function trimOffice(o) {
  const a = (o && o.address) || {}, c = a.city || {};
  return {
    code: o && o.code, name: o && o.name, nameEn: o && o.nameEn, aps: !!(o && o.isAPS),
    address: { fullAddress: a.fullAddress, quarter: a.quarter, street: a.street, city: { name: c.name, postCode: c.postCode } },
  };
}

// A very long row (pasted junk) is parsed only around its phone number.
function parseWindow(chunk) {
  if (chunk.length <= CHUNK_PARSE_MAX) return chunk;
  const at = phoneIndexOf(chunk);
  const from = Math.max(0, Math.min(at < 0 ? 0 : at - 3000, chunk.length - CHUNK_PARSE_MAX));
  return chunk.slice(from, from + CHUNK_PARSE_MAX);
}

// Keep a long location phrase to its two ends (cut on spaces): the office words
// sit next to the name/phone, and the matcher's cost grows with query length.
function capQuery(s, max) {
  s = String(s || '');
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  const head = s.slice(0, half), tail = s.slice(-half);
  return head.slice(0, Math.max(head.lastIndexOf(' '), 0)) + ' ' + tail.slice(tail.indexOf(' ') + 1);
}

const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// A text field: a string, a number, or nothing (an object or array is never turned
// into text; String() could throw on it).
const textField = (v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

// ---------- which office ----------
// Customers write the office in their own words, next to notes that also contain
// street and town names ("119 купени в България", "Тениска Левски размер М"). So the
// office is found in steps, and a guess is never passed off as an answer:
//
//   1. officeWords: only the parts of the message that talk about the office count;
//   2. the town they name decides which offices are looked at, at all;
//   3. each of those is scored by its name, quarter, street and their numbers
//      ("Младост 4", "Цар Симеон 133");
//   4. `sure` needs words that tell the best office apart from its neighbours.
//      Without them the seller picks from the list.

// The words that say "this is about an office".
const MARK = new Set(['еконт', 'econt', 'ekont', 'офис', 'офиса', 'офисът', 'office', 'ofis', 'ofisa', 'автомат', 'автомата', 'автоматът',
  'еконтомат', 'еконтомата', 'econtomat', 'ekontomat', 'апс', 'aps']);
const APS_WORDS = new Set(['автомат', 'автомата', 'автоматът', 'еконтомат', 'еконтомата', 'econtomat', 'ekontomat', 'апс', 'aps']);
const isApsName = (s) => words(s).some((w) => APS_WORDS.has(w));
// The words in front of a street, a quarter or a town: what follows is a place.
const GEO = new Set(['гр', 'град', 'кв', 'квартал', 'жк', 'ж', 'комплекс', 'ул', 'улица', 'бул', 'булевард', 'бл', 'блок', 'пл', 'площад', 'село', 'район', 'ulica', 'bul', 'kv', 'gr', 'jk']);
const STREET = new Set(['ул', 'улица', 'бул', 'булевард', 'пл', 'площад', 'ulica', 'bul']);
const QUARTER = new Set(['кв', 'квартал', 'жк', 'комплекс', 'район', 'kv', 'jk']);
const REGION = new Set(['обл', 'област', 'общ', 'община']);
const LINK = new Set(['до', 'в', 'във', 'на', 'при', 'срещу', 'от', 'към', 'и', 'или', 'с', 'със', 'за', 'зад', 'пред', 'близо', 'около', 'к', 'do', 'v', 'na', 'za', 'ili']);
// After the office word these point at something nearby ("офиса до Сердика"), not at the
// office's own name.
const NEAR = new Set(['до', 'срещу', 'при', 'зад', 'пред', 'близо', 'около', 'do']);
// Said around an office but never part of one.
const NEUTRAL = new Set(['моля', 'преглед', 'прегледа', 'прегледан', 'тест', 'тества', 'опция', 'опцията', 'възможност', 'без', 'не', 'наложен', 'наложена',
  'наложения', 'платеж', 'платежа', 'нп', 'сума', 'сумата', 'общо', 'цена', 'лв', 'лева', 'лев', 'евро', 'eur', 'bgn', 'доставка', 'доставката', 'адрес', 'адреса',
  'адресът', 'получаване', 'град', 'благодаря', 'мерси', 'поздрави', 'здравейте', 'получател', 'тел', 'телефон', 'гсм', 'gsm', 'вх', 'ет', 'ап', 'партер', 'магазин',
  'преди', 'плащане', 'клон', 'клона', 'най', 'близкия', 'номер', 'no']);
// Words many offices share: alone they do not single one out.
const COMMON = new Set(['център', 'центъра', 'централен', 'centar', 'center', 'centur', 'парк', 'гара', 'мол', 'база', 'болница', 'бизнес', 'шосе', 'пазар', 'пазара',
  'училище', 'университет', 'бц', 'тц', 'мост', 'паметник', 'българия', 'север', 'юг', 'изток', 'запад', 'нов', 'нова', 'стар', 'стара', 'голям', 'малък',
  'лидл', 'билла', 'била', 'кауфланд', 'фантастико', 'мол', 'супермаркет']);
// Words in an office's name that say nothing about it.
const NAME_FILL = new Set(['еконт', 'econt', 'офис', 'еконтомат', 'автомат', 'апс', 'aps', 'ул', 'бул', 'кв', 'жк', 'гр', 'с', 'до', 'на', 'и', 'в', 'при', 'ал', 'св']);
// Short ways to write a town of two words.
const TOWN_SHORT = { 'в търново': 'велико търново', 'вел търново': 'велико търново', 'търново': 'велико търново', 'v tarnovo': 'велико търново',
  'ст загора': 'стара загора', 'н загора': 'нова загора', 'г оряховица': 'горна оряховица', 'д оряховица': 'долна оряховица', 'г делчев': 'гоце делчев' };
// Towns that are also everyday words, months or names: outside an office clause they
// count only when nothing else is said in that clause.
const WORDY_TOWN = new Set(['септември', 'елена', 'роман', 'лом', 'бяла', 'кула', 'завет', 'котел', 'баня', 'троян', 'левски', 'раковски', 'стамболийски',
  'тервел', 'кубрат', 'исперих', 'искър', 'батак', 'земен', 'съединение', 'опака', 'правец', 'любимец', 'мартен', 'борово', 'средец', 'рила', 'шипка', 'мелник']);

// Latin letters the way customers type Bulgarian ("Mladost", "Chaika", "Turnovo"),
// brought to the same rough spelling as the Cyrillic word, so the two can be compared.
const LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'c', ч: 'C', ш: 'S', щ: 'St', ъ: 'a', ь: 'i', ю: 'iu', я: 'ia' };
const isLatin = (w) => /^[a-z]+$/.test(w);
const SOUNDS = new Map();
function sound(w) {
  let s = SOUNDS.get(w);
  if (s != null) return s;
  s = /[а-я]/.test(w) ? w.replace(/[а-я]/g, (c) => LAT[c] || c)
    : w.replace(/sht/g, 'St').replace(/sh/g, 'S').replace(/ch/g, 'C').replace(/zh/g, 'j').replace(/ts|tz/g, 'c').replace(/ph/g, 'f').replace(/w/g, 'v')
      .replace(/x/g, 'h').replace(/q|ya|ja/g, 'ia').replace(/yu|ju/g, 'iu').replace(/y/g, 'i').replace(/ck/g, 'k');
  s = s.replace(/ii+/g, 'i');   // "Тракия", "Trakia", "Trakiya"
  if (SOUNDS.size > 20000) SOUNDS.clear();
  SOUNDS.set(w, s);
  return s;
}
// One letter wrong, missing, extra, or two swapped ("Пловидв", "Бургаз").
function oneSlip(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
// How a written word stands to an office's word: 1 the word itself, .8 a form of it
// ("Чайката"), .6 a slip or the word in Latin letters, 0 another word.
function likeness(q, w) {
  if (q === w) return 1;
  if (/\d/.test(q) || /\d/.test(w)) return 0;
  if (isLatin(q) !== isLatin(w)) { const a = sound(q), b = sound(w); return a === b ? 0.9 : a.length >= 5 && oneSlip(a, b) ? 0.6 : 0; }
  if (q.length >= 4 && w.length >= 4 && Math.abs(q.length - w.length) <= 3 && (q.startsWith(w) || w.startsWith(q))) return 0.8;
  return q.length >= 6 && w.length >= 6 && oneSlip(q, w) ? 0.6 : 0;
}
const isNum = (w) => /^\d{1,3}[а-яa-z]?$/.test(w);
// ... or a single letter that names a part of a quarter ("Левски Г").
const isTag = (w) => isNum(w) || (/^[а-я]$/.test(w) && !LINK.has(w) && !GEO.has(w));
// "Младост 4", "Дружба-2", "Цар Симеон №133", "Левски Г": a word and the number (or
// letter) right after it.
function numbersOf(list) {
  const out = new Map();
  for (let i = 1; i < list.length; i++) {
    const w = list[i - 1] === 'бл' ? 'блок' : list[i - 1];
    if (w.length >= 3 && !isNum(w) && isTag(list[i]) && !out.has(w)) out.set(w, list[i]);
  }
  return out;
}

// Everything the finder needs to know about an office list, worked out once per list.
const BOOKS = new WeakMap();
const TOWN_PREFIX = new Set(['гр', 'град', 'с', 'село']);
function townName(o) {
  const w = words(o && o.address && o.address.city && o.address.city.name);
  while (w.length > 1 && TOWN_PREFIX.has(w[0])) w.shift();
  return w.join(' ');
}
function officeBook(offices) {
  let book = BOOKS.get(offices);
  if (book) return book;
  book = { list: [], towns: new Map(), byPost: new Map(), vocab: new Set(), sounds: new Set() };
  for (const o of offices) {
    if (!o || o.code == null || !isCustomerOffice(o)) continue;
    const a = o.address || {}, town = townName(o), tw = new Set(town.split(' '));
    const nameAll = words(o.name).filter((w, i, all) => !NAME_FILL.has(w) && !(tw.has(w) && all.indexOf(w) === i));
    const quarter = words(a.quarter), street = words(a.street), full = words(a.fullAddress);
    const known = new Set([...quarter, ...street, ...nameAll]);
    const f = {
      o, town, aps: !!o.aps || isApsName(o.name),
      name: nameAll.filter((w, i, all) => w.length >= 2 && !isNum(w) && !(w === 'град' && all.length > 1)), nameNum: numbersOf(nameAll),
      quarter: quarter.filter((w) => w.length >= 3 && !GEO.has(w)), quarterNum: numbersOf(quarter),
      street: street.filter((w) => w.length >= 3 && !GEO.has(w)), streetNum: numbersOf(full),
      other: [...new Set(full)].filter((w) => w.length >= 4 && !known.has(w) && !tw.has(w) && !GEO.has(w)),
    };
    const i = book.list.push(f) - 1;
    if (town.length >= 2) {
      if (!book.towns.has(town)) book.towns.set(town, []);
      book.towns.get(town).push(i);
    }
    const pc = String((a.city && a.city.postCode) || '');
    if (/^\d{4}$/.test(pc)) { if (!book.byPost.has(pc)) book.byPost.set(pc, new Set()); book.byPost.get(pc).add(town); }
    for (const w of [...f.name, ...f.quarter, ...f.street]) { book.vocab.add(w); book.sounds.add(sound(w)); }
  }
  BOOKS.set(offices, book);
  return book;
}

// The message cut into clauses, each a list of lowercase words. A dot after an
// abbreviation ("ул. Цар Симеон", "гр. Варна") does not end a clause: it is set aside
// as another dot until the cutting is done.
const ABBR_DOT = /(^|[^\p{L}])(ул|бул|гр|кв|жк|ж|к|бл|вх|ет|ап|пл|с|св|ген|проф|акад|инж|арх|кап|полк|ал|в|г|н|ст|вел|обл|общ|бр|тел|м-н|д-р)\.(?=\s*[\p{L}\d])/giu;
function clausesOf(text) {
  let s = String(text);
  for (let k = 0; k < 2; k++) s = s.replace(ABBR_DOT, (m, pre, w) => pre + w + '\u2024');   // twice: "ж.к."
  return s.split(/[\n,;|()!?•]+|\s[-–—]+\s|\.(?=\s|$)/).map((raw) => ({ raw: raw.replace(/\u2024/g, '.').replace(/\s+/g, ' ').trim(), w: words(raw) }));
}

// The towns written in a run of words, longest name first: [{ town, from, to }].
// `loose` also takes a slip or Latin letters ("Пловидв", "Varna").
function townsIn(w, book, loose) {
  const out = [];
  for (let i = 0; i < w.length; i++) {
    for (let n = Math.min(3, w.length - i); n >= 1; n--) {
      const s = w.slice(i, i + n).join(' ');
      let town = book.towns.has(s) ? s : TOWN_SHORT[s] && book.towns.has(TOWN_SHORT[s]) ? TOWN_SHORT[s] : null, slip = false;
      if (!town && loose && s.length >= 4 && !book.vocab.has(s)) {
        const q = sound(s), lat = isLatin(s.replace(/ /g, ''));
        for (const t of book.towns.keys()) {
          if (Math.abs(t.length - s.length) > 2 || t.split(' ').length !== n) continue;
          const u = sound(t);
          if (lat && q === u) { town = t; slip = false; break; }
          if (s.length >= 5 && oneSlip(q, u) && !town) { town = t; slip = true; }
        }
      }
      if (!town) continue;
      const before = w[i - 1];
      // A street or a region named after a town ("ул. Козлодуй", "обл. Пловдив", "Васил Левски").
      const notTown = STREET.has(before) || REGION.has(before) || (s === 'търново' && before === 'малко') || (n === 1 && before && WORDY_TOWN.has(s) && isCommonFirstName(before));
      if (!notTown) out.push({ town, slip, from: i, to: i + n });
      i += n - 1;
      break;
    }
  }
  return out;
}

// Which words of the message are about the office. Returns the towns named, the
// content words ({ w, tight }), the numbers next to them, and `asked`, the customer's
// own words for the office. "Tight" words stand in an
// unbroken row of place words around the office word, the town or "ул."/"кв.";
// a word after ordinary talk ("Еконт София, искам тениска Левски") is loose: it may
// order the suggestions but never makes the choice sure.
function officeWords(source, book) {
  const isMark = (w) => MARK.has(w), isSkip = (w) => LINK.has(w) || NEUTRAL.has(w) || GEO.has(w) || MARK.has(w);
  const info = clausesOf(source).map(({ raw, w }) => ({ raw, w, mark: w.findIndex(isMark), towns: townsIn(w, book, false) }));
  // A clause that names a town without an office word counts when nothing but place
  // words stand in it, or when the town is not an everyday word.
  const known = (w) => book.vocab.has(w) || /^\d+$/.test(w) || isNum(w) || isSkip(w) || (w.length >= 4 && isLatin(w) && book.sounds.has(sound(w)));
  const inTown = (c, i) => c.towns.some((x) => i >= x.from && i < x.to);
  const pure = (c) => c.w.length > 0 && c.w.every((w, i) => inTown(c, i) || known(w));
  const empty = (c) => c.w.every((w) => NEUTRAL.has(w) || LINK.has(w) || /^\d+$/.test(w));
  for (const c of info) { c.pure = pure(c); c.empty = empty(c); }
  // An office word with a town beats a town on its own, and that beats a town dropped
  // in ordinary talk ("Тениска ЦСКА София … Еконт Лом").
  const said = info.some((c) => c.mark >= 0 && c.towns.length), alone = info.some((c) => c.mark < 0 && c.towns.length && c.pure);
  for (const c of info) c.anchor = c.mark >= 0 || (c.towns.length > 0 && !said && (c.pure || (!alone && c.towns.some((x) => !WORDY_TOWN.has(x.town)))));
  // No town by name: its postcode ("до 9000 Чайка") ...
  if (!info.some((c) => c.anchor && c.towns.length)) for (const c of info) {
    c.w.forEach((w, i) => { const at = /^\d{4}$/.test(w) && book.byPost.get(w); if (at && at.size === 1) c.towns.push({ town: [...at][0], from: i, to: i + 1 }); });
    if (c.towns.length) c.anchor = true;
  }
  // ... or a slip or Latin letters, but only right by an office word or in a short
  // clause of its own.
  if (!info.some((c) => c.anchor && c.towns.length)) {
    for (const c of info) if (c.mark >= 0 || c.w.length <= 3) { c.towns = townsIn(c.w, book, true); if (c.towns.length) { c.anchor = true; c.slip = c.towns.some((x) => x.slip); } }
  }
  // Clauses next to an anchor that hold only place words belong to it ("Еконт Варна,
  // Чайка"); so does one that starts with "ул.", "кв.", "жк".
  const use = info.map((c) => c.anchor);
  const chain = (from, step) => { for (let i = from + step; i >= 0 && i < info.length; i += step) { if (info[i].empty) continue; if (use[i]) break; if (info[i].pure || GEO.has(info[i].w[0])) use[i] = true; else break; } };
  info.forEach((c, i) => { if (c.anchor) { chain(i, 1); chain(i, -1); } });
  if (!use.some(Boolean)) info.forEach((c, i) => { if (c.pure && !c.empty) use[i] = true; });

  const towns = new Map(), content = new Map(), nums = new Map(), quarters = new Set(), townWords = new Map();
  let firstTown = 6;
  const addWord = (w, tight) => { const c = content.get(w); if (!c || (tight && !c.tight)) content.set(w, { w, tight }); };
  info.forEach((c, k) => {
    if (!use[k]) return;
    const { w, mark } = c;
    for (const x of c.towns) if (!towns.has(x.town)) { towns.set(x.town, firstTown); firstTown = 0; townWords.set(x.town, w.slice(x.from, x.to)); }
    // Where the unbroken row of place words starts: at the office word, else at the town, else at the first word.
    const start = mark >= 0 ? mark : c.towns.length ? c.towns[0].from : 0;
    const take = (i, tight) => { if (!inTown(c, i) && !isSkip(w[i]) && !isNum(w[i]) && w[i].length >= 2 && !/^\d+$/.test(w[i])) addWord(w[i], tight && !(w[i] === 'българия' && !STREET.has(w[i - 1]))); };
    let tight = true, any = 0;
    for (let i = start; i < w.length; i++) {
      if (tight && i > 0 && isTag(w[i]) && w[i - 1].length >= 2) { const key = w[i - 1] === 'бл' ? 'блок' : w[i - 1]; if (key.length >= 3 && !nums.has(key)) nums.set(key, w[i]); continue; }
      if (GEO.has(w[i])) tight = true;
      else if (NEAR.has(w[i]) && i > start && !inTown(c, i + 1) && !MARK.has(w[i + 1])) tight = false;   // ("с Еконт до Пловдив" is a town)
      else if (!inTown(c, i) && !known(w[i])) { if (w[i].length > 2) { addWord(w[i], false); tight = false; } continue; }
      if (QUARTER.has(w[i - 1]) && tight && !isSkip(w[i])) quarters.add(w[i]);
      if (inTown(c, i) || (!isSkip(w[i]) && !isNum(w[i]))) any++;
      take(i, tight);
    }
    // Words before the office word: "Варна Чайка, офис Еконт" yes; "тениска Левски до
    // офис на Еконт София" no (a linking word stands between, and the office follows).
    tight = !(mark > 0 && any && LINK.has(w[start - 1]));
    for (let i = start - 1; i >= 0; i--) {
      if (!inTown(c, i) && !known(w[i])) { if (w[i].length > 2) { addWord(w[i], false); tight = false; } continue; }
      take(i, tight);
      if (tight && isNum(w[i]) && i > 0 && w[i - 1].length >= 3 && !nums.has(w[i - 1])) nums.set(w[i - 1], w[i]);
    }
  });
  // For the offices of one town, another town's name in the message is a word like any
  // other: "София, офис Левски" is an office in Sofia, not the town of Levski.
  const forTown = new Map();
  for (const t of towns.keys()) {
    const extra = [];
    for (const [u, ws] of townWords) if (u !== t) for (const w of ws) if (!content.has(w)) extra.push({ w, tight: true });
    forTown.set(t, [...content.values(), ...extra]);
  }
  const all = info.filter((c, k) => use[k]);
  const says = (c) => c.w.some((w) => !isSkip(w) && !/^\d+$/.test(w));   // more than "до офис на Еконт"
  return { towns, content: [...content.values()], forTown, nums, quarters, asked: all.filter(says).map((c) => c.raw).join(', ').slice(0, 60), slip: all.some((c) => c.slip), aps: all.some((c) => c.w.some((w) => APS_WORDS.has(w))) };
}

const CLASS_PTS = { name: 10, quarter: 8, street: 8, other: 3 };
function scoreOffice(f, q) {
  let score = q.towns.get(f.town) || 0, strong = 0;
  const hits = new Set(), nameHit = new Set();
  const content = q.forTown.get(f.town) || q.content;
  for (const { w, tight } of content) {
    let best = 0, cls = null, word = null;
    for (const k of ['name', 'quarter', 'street', 'other']) for (const x of f[k]) {
      const l = likeness(w, x); if (!l) continue;
      if (k === 'name' && tight) nameHit.add(x);
      const p = CLASS_PTS[k] * l;
      if (p > best) { best = p; cls = k; word = x; }
    }
    if (!best) continue;
    // A first name points at half the streets in Bulgaria ("…звънете на Васил").
    if (isCommonFirstName(w) && cls !== 'name' && !(f.street.length > 1 && f.street.some((x) => x !== word && content.some((c) => c.tight && likeness(c.w, x))))) best *= 0.2;
    const common = COMMON.has(w) || COMMON.has(word);
    if (common) best *= 0.5;
    if (!tight) best *= 0.4;
    score += best;
    if (tight && cls !== 'other' && !common && best >= 4) strong++;
    if (tight && cls !== 'other') hits.add(word);
  }
  // The number next to a word decides between "Младост 1" and "Младост 4".
  let numbered = false;
  for (const [w, n] of q.nums) {
    let seen = false;
    for (const [m, right, wrong] of [[f.nameNum, 14, -12], [f.quarterNum, 10, -10], [f.streetNum, 14, -8]]) {
      let x = null; for (const [k, v] of m) if (likeness(w, k) >= 0.8) { x = v; break; }
      if (x == null) continue;
      seen = true;
      if (x === n) { score += right; strong++; hits.add(w + ' ' + n); if (m === f.nameNum) numbered = true; break; }
      // ("1" and "1А" may be the same place written in a hurry: no say either way)
      if (parseInt(x, 10) !== parseInt(n, 10) || isNaN(parseInt(n, 10))) { score += wrong; if (m !== f.streetNum) { strong--; break; } }
    }
    if (!seen && [...hits].some((h) => likeness(w, h) >= 0.8)) score -= 4;   // a number this office knows nothing about
  }
  // "кв. Витоша" is the quarter, not the boulevard or a building named after it.
  if (q.quarters.size && f.quarter.length && f.quarter.every((x) => [...q.quarters].some((w) => likeness(w, x) >= 0.8) || content.some((c) => c.tight && likeness(c.w, x) >= 0.8))) { score += 6; hits.add('кв ' + f.quarter.join(' ')); }
  // Every word of the office's own name was written.
  const full = f.name.length > 0 && f.name.every((x) => nameHit.has(x)) && ![...f.nameNum].some(([k, v]) => !f.name.includes(k) ? false : q.nums.get(k) !== v && ![...q.nums].some(([a, b]) => b === v && likeness(a, k) >= 0.8));
  if (full) { score += 8; strong++; } else if (nameHit.size) score -= 1.5 * f.name.filter((x) => !nameHit.has(x)).length;
  if (q.aps) score += f.aps ? 6 : 0; else if (f.aps) score -= 2;
  return { f, score: Math.round(score * 10) / 10, strong, full, numbered, hits, nameHit };
}

const PICK_MAX = 8;
const asCandidate = (f, score) => ({ code: f.o.code, name: f.o.name, address: (f.o.address && f.o.address.fullAddress) || '', city: (f.o.address && f.o.address.city && f.o.address.city.name) || '', postCode: (f.o.address && f.o.address.city && f.o.address.city.postCode) || '', score });
// The offices a message can mean, best first, and whether the first one is certain:
// { candidates, sure, town, asked }. `town` is set when the message names a town and no
// office in it: the list is then every office there. `asked`: the customer's words.
function findOffice(source, offices, max) {
  const book = officeBook(offices);
  const q = officeWords(source, book);
  const answer = (list, sure, town) => ({ candidates: list, sure: !!sure, town: town || '', asked: q.asked });
  const none = answer([]);
  if (!book.list.length) return none;
  const pool = q.towns.size ? [...new Set([...q.towns.keys()].flatMap((t) => book.towns.get(t) || []))].map((i) => book.list[i]) : book.list;
  if (!q.towns.size && !q.content.length) return none;
  const ranked = pool.map((f) => scoreOffice(f, q)).filter((r) => r.score > 0 || q.towns.size).sort((a, b) => b.score - a.score || a.f.o.name.localeCompare(b.f.o.name, 'bg'));
  if (!ranked.length) return none;
  const top = ranked[0], rest = ranked.slice(1);
  if (q.towns.size && pool.length === 1) {
    // "Еконт Левски": the town, or the office of that name in another town?
    const same = WORDY_TOWN.has(top.f.town) ? book.list.filter((f) => f.town !== top.f.town && f.name.includes(top.f.town)) : [];
    return answer([top.f, ...same].slice(0, PICK_MAX).map((f) => asCandidate(f, 0)), !q.slip && !same.length);
  }
  const said = ranked.filter((r) => r.hits.size || r.score > 6);
  // Only the town was understood: every office there by name, automats last (first when
  // one was asked for).
  if (q.towns.size && !said.length) {
    const all = pool.slice().sort((a, b) => (a.aps - b.aps) * (q.aps ? -1 : 1) || a.o.name.localeCompare(b.o.name, 'bg'));
    return answer(all.map((f) => asCandidate(f, 0)), false, (pool[0].o.address.city || {}).name);
  }
  // Another office answers to the same words: "Младост" is also "Младост 1", "Младост 4".
  // (not when its own name with its own number was written: "Младост 1")
  const twin = !(top.full && top.numbered) && rest.some((r) => (r.nameHit.size || !q.towns.size) && [...top.hits].every((h) => r.hits.has(h)));
  // Without a town the office's whole name has to be there ("офис Чайка").
  const enough = top.strong > 0 && top.hits.size > 0 && (q.towns.size > 0 || top.full);
  const sure = enough && !twin && !q.slip && (!rest.length || top.score - rest[0].score >= 4);
  return answer((said.length ? said : ranked).slice(0, max || PICK_MAX).map((r) => asCandidate(r.f, r.score)), sure);
}

// "Еконт Смолян Устово Ива 0888…": the parser took "Устово" for a part of the name. The
// office list knows better: an office's word in front of a first name goes back to it.
function trimName(parsed, offices) {
  const w = String(parsed.recipientName || '').split(' '), vocab = officeBook(offices).vocab;
  while (w.length > 1 && !isGiven(w[0]) && isGiven(w[1]) && vocab.has(w[0].toLowerCase())) w.shift();
  parsed.recipientName = w.join(' ');
}

// ---------- the old routes ----------

// The office search box: what was typed, read as an office: up to 12 offices, or all
// of a town's when only the town was typed.
function searchOffices(q, offices) {
  return findOffice('офис ' + typedWords(capQuery(textField(q), SEARCH_MAX), offices), offices, SEARCH_LIST);
}
// Half-typed words are finished: to a town ("пловд"), else to the shortest word that
// starts so ("цариг"); three letters only when a single word does.
function typedWords(q, offices) {
  const book = officeBook(offices), all = [...book.vocab, ...book.towns.keys()];
  return words(q).map((w) => {
    if (w.length < 3 || isNum(w) || book.vocab.has(w) || book.towns.has(w) || MARK.has(w) || GEO.has(w)) return w;
    const fit = [...new Set(all.filter((x) => x.startsWith(w)))].sort((a, b) => a.length - b.length);
    return fit.find((x) => book.towns.has(x)) || (w.length > 3 || fit.length === 1 ? fit[0] : '') || w;
  }).join(' ');
}

// An error from opts.loadOffices: its message is shown as the office error. One
// marked `transient` (the app's own server could not be reached) fails the whole
// read instead, as the old route itself would have failed.
const errText = (e) => String((e && e.message) || e || '');

// One message, read for the single-parcel editor (the old /api/parse).
// opts: { lang, loadOffices: async () => offices }
async function parseSingle(rawText, opts) {
  opts = opts || {};
  const lang = opts.lang;
  const raw = textField(rawText);
  if (raw.length > PARSE_MAX_TEXT) return { ok: false, code: 'text_too_long', error: message(lang, 'parse_too_long') };
  const text = stripNoise(raw);
  // Several parcels that reached the single editor (the browser counts phones with
  // its own pattern and can miss "0888/123456"): never show just the first one and
  // silently drop the rest.
  const parcels = namedParcelCount(text);
  if (parcels >= 2) return { ok: false, code: 'multi_parcel', count: parcels, error: message(lang, 'multi_parcel', { n: parcels }) };
  const parsed = parseMessage(text);
  let found = { candidates: [], sure: false, town: '', asked: '' };
  if (parsed.deliveryType === 'office') {
    try {
      const offices = await opts.loadOffices();
      trimName(parsed, offices);
      found = findOffice(officeSource(text, parsed), offices);
    } catch (e) {
      if (e && e.transient) return { ok: false, error: errText(e), transient: true, stale: !!e.stale };
      return { ok: true, parsed, candidates: [], officesError: errText(e) };
    }
  }
  return { ok: true, parsed, candidates: found.candidates, sure: found.sure, town: found.town, asked: found.asked };
}

// Several parcels in one paste (the old /api/parse-batch). Splits per phone number,
// parses each chunk, detects existing waybill numbers (those rows are for tracking,
// not creation), and finds each row's office. A row whose office is not certain gets NO
// candidates, only suggestions (and `town` when just the town was written), so the UI
// asks instead of preselecting a guess that a batch run would ship to.
// opts: { lang, loadOffices, verify: async () => true | false | null (null = could
//   not tell), yieldRow: async () => {} between rows, alive: () => bool, now }
async function parseBatch(rawText, opts) {
  opts = opts || {};
  const lang = opts.lang;
  const now = opts.now || Date.now;
  const text = textField(rawText);
  if (text.length > BATCH_MAX_TEXT) return { ok: false, code: 'batch_too_big', error: message(lang, 'batch_too_long') };
  // Cheap pre-check before the splitter runs on a paste with thousands of numbers.
  const phones = countPhones(text);
  if (phones > BATCH_MAX_ROWS * 3) return { ok: false, code: 'batch_too_big', error: message(lang, 'batch_too_many', { n: phones, max: BATCH_MAX_ROWS }) };
  const chunks = splitBatch(text);
  if (chunks.length > BATCH_MAX_ROWS) {
    return { ok: false, code: 'batch_too_big', error: message(lang, 'batch_too_many', { n: chunks.length, max: BATCH_MAX_ROWS }) };
  }
  let offices = null, officesError = null;
  try {
    // A login Econt has rejected gets no office matching (it would only lead to
    // creates that fail): the rows say so instead.
    const verdict = opts.verify ? await opts.verify() : null;
    if (verdict === false) officesError = message(lang, 'bad_login');
    else offices = await opts.loadOffices();
  } catch (e) {
    if (e && e.transient) return { ok: false, error: errText(e), transient: true, stale: !!e.stale };
    officesError = errText(e);
  }
  let spent = 0, skipped = false;
  const rows = [];
  for (let i = 0; i < chunks.length; i++) {
    if (opts.yieldRow) await opts.yieldRow();
    if (opts.alive && !opts.alive()) return { ok: false, stale: true, error: '' }; // superseded: stop working
    const t0 = now();
    const chunk = chunks[i];
    const parsed = parseMessage(parseWindow(chunk));
    const trackNum = findWaybill(chunk);
    const row = { chunk, parsed, candidates: [], trackNum };
    if (offices && offices.length && parsed.deliveryType === 'office') {
      if (spent > BATCH_BUDGET_MS) skipped = true;
      else {
        // A batch row is shipped without anyone looking at the office, so only a sure
        // one is put in it. Otherwise the row asks, and the likely offices go back as
        // suggestions.
        trimName(parsed, offices);
        const found = findOffice(officeSource(parseWindow(chunk), parsed), offices);
        if (found.sure) row.candidates = found.candidates;
        else if (found.candidates.length) { row.ambiguous = true; row.suggestions = found.candidates; if (found.town) row.town = found.town; }
      }
    }
    // (the time between rows, where the page yields or sleeps, never counts)
    spent += Math.min(Math.max(now() - t0, 0), ROW_MAX_MS);
    rows.push(row);
  }
  if (skipped && !officesError) officesError = message(lang, 'batch_slow');
  return { ok: true, rows, officesError };
}

return {
  LIMITS, MESSAGES, message, trimOffice, capQuery, parseWindow, textField, words,
  findOffice, searchOffices, parseSingle, parseBatch,
};
}));
