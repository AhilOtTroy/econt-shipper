'use strict';

// The recipient's name, wherever and however it is written.
//
//   node tests/names.js
//
// 1. 30 names in 36 orders of name, phone and office, in small letters, in capitals,
//    with a nickname, a label or a bullet; the office has to come out right as well.
// 2. Names that are also towns, streets and everyday words.
// 3. Messages without a name: none may be made up.
//
// All names and phones are made up.

const path = require('path');
const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'public/core/parser.js'));
const M = require(path.join(ROOT, 'public/core/match.js'));
const { productionOffices } = require('./fixtures/offices');
const { sofiaOffices, townOffices } = require('./fixtures/sofia');

const started = Date.now(), results = [];
const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' :: ' + extra : ''));
const OFFICES = sofiaOffices().concat(productionOffices().map(M.trimOffice).filter((o) => o.address.city.name !== 'София'), townOffices());
const load = async () => OFFICES;
const nameOf = (text) => P.parseMessage(P.stripNoise(text)).recipientName;

// ---------- 1 ----------
const NAMES = ['Иван Петров', 'Мария Иванова', 'Никола Георгиев', 'Елена Тодорова', 'Радостина Вълчева', 'Ивайло Цветков', 'Гергана Добрева', 'Пламен Кръстев', 'Анна-Мария Петрова', 'Стефани Христова', 'Мирослав Бонев', 'Айше Мехмед', 'Мехмед Али',
  'Красимир Дамянов Илиев', 'Ива', 'Теодор', 'Йоана Русева', 'Кристиян Младенов', 'Росен Белчев', 'Цветелина Златева', 'Ахмед Юсеин', 'Виолета Манева', 'Лъчезар Ангелов', 'Денислав Гочев', 'Радомир Митов', 'Деян Топалов', 'Преслав Рангелов', 'Наско', 'Жоро Стоев', 'Биляна Груева'];
const PLACES = ['Варна Чайка', 'София Младост 4', 'Радомир', 'Пловдив Тракия', 'Смолян Устово', 'София Цар Симеон 133', 'Стара Загора', 'Елин Пелин'];
const FORMS = {
  'name, phone, office': (n, p, o) => `${n}, ${p}, Еконт ${o}`, 'name phone office': (n, p, o) => `${n} ${p} Еконт ${o}`, 'name phone office, no "Еконт"': (n, p, o) => `${n} ${p} ${o}`,
  'lines: name, phone, office': (n, p, o) => `${n}\n${p}\nЕконт ${o}`, 'lines: name, office, phone': (n, p, o) => `${n}\nЕконт ${o}\n${p}`, 'lines: phone, name, office': (n, p, o) => `${p}\n${n}\nЕконт ${o}`,
  'lines: office, name, phone': (n, p, o) => `Еконт ${o}\n${n}\n${p}`, 'lines: office, phone, name': (n, p, o) => `Еконт ${o}\n${p}\n${n}`, 'lines: phone, office, name': (n, p, o) => `${p}\nЕконт ${o}\n${n}`,
  'office, name, phone': (n, p, o) => `Еконт ${o}, ${n}, ${p}`, 'office name phone': (n, p, o) => `Еконт ${o} ${n} ${p}`, 'name office phone': (n, p, o) => `${n} Еконт ${o} ${p}`, 'name, office, phone': (n, p, o) => `${n}, Еконт ${o}, ${p}`,
  'phone name office': (n, p, o) => `${p} ${n} Еконт ${o}`, 'phone, name, office': (n, p, o) => `${p}, ${n}, Еконт ${o}`, 'phone office name': (n, p, o) => `${p} Еконт ${o} ${n}`, 'phone, office, name': (n, p, o) => `${p}, Еконт ${o}, ${n}`,
  'office, phone, name': (n, p, o) => `Еконт ${o}, ${p}, ${n}`, 'office phone name': (n, p, o) => `Еконт ${o} ${p} ${n}`,
  greeting: (n, p, o) => `Здравейте, искам да поръчам. ${n}, ${p}, Еконт ${o}. Благодаря!`, 'казвам се': (n, p, o) => `Здравейте, казвам се ${n}, телефон ${p}, до офис на Еконт ${o}`, 'на името на': (n, p, o) => `Пратете на името на ${n} тел ${p} офис Еконт ${o}`,
  form: (n, p, o) => `Получател: ${n}\nТелефон: ${p}\nОфис: ${o}`, 'form in English': (n, p, o) => `Name: ${n}\nPhone: ${p}\nOffice: ${o}`, 'за': (n, p, o) => `За ${n}, ${p}, Еконт ${o}`, 'office first, на името': (n, p, o) => `Може ли до офис на Еконт ${o}, на името на ${n}, ${p}`,
  'small letters': (n, p, o) => `${n.toLowerCase()} ${p} еконт ${o.toLowerCase()}`, 'small letters, commas': (n, p, o) => `${n.toLowerCase()}, ${p}, еконт ${o.toLowerCase()}`, capitals: (n, p, o) => `${n.toUpperCase()} ${p} ЕКОНТ ${o.toUpperCase()}`,
  dashes: (n, p, o) => `${n} - ${p} - Еконт ${o}`, 'amount first': (n, p, o) => `45 лв ${n} ${p} Еконт ${o}`, nickname: (n, p, o) => `${n} (Пешо), ${p}, Еконт ${o}, НП 100, преглед`, bullet: (n, p, o) => `* ${n}, ${p}, Еконт ${o}`, 'numbered list': (n, p, o) => `1. ${n} ${p} Еконт ${o}`,
  'тел:': (n, p, o) => `${n} тел: ${p} Еконт ${o}`, emoji: (n, p, o) => `${n} 📞 ${p} 📦 Еконт ${o}`,
};

// ---------- 2 ----------
const PH = '0888123456';
const WRITTEN = [
  // first names and surnames that are also towns
  ['Мария Шипка', `Мария Шипка ${PH} Еконт Варна Чайка`], ['Мария Шипка', `Мария Шипка\n${PH}\nВарна офис Чайка`], ['Иван Троян', `Иван Троян ${PH} Еконт Пловдив Тракия`], ['Стоян Левски', `Стоян Левски, ${PH}, Еконт Русе Център`], ['Мария Иванова Шипка', `Мария Иванова Шипка, ${PH}, Еконт Варна Чайка`],
  ['Искър Иванов', `Искър Иванов, ${PH}, Еконт Варна Чайка, НП 20 €`], ['Искър Петров', `Еконт Варна Чайка, Искър Петров, ${PH}`], ['Радомир Петров', `Радомир Петров ${PH} Еконт Варна Чайка`], ['Радомир Петров', `Радомир Петров\nЕконт Варна Чайка\n${PH}`], ['Радомир', `Радомир, ${PH}, Еконт Варна Чайка`],
  ['Преслав Илиев', `Преслав Илиев, ${PH}, Еконт Радомир, НП 110 €, преглед и тест`], ['Преслав Илиев', `Име: Преслав Илиев\nТел: ${PH}\nОфис: Варна Чайка`], ['Елин Стоянов', `Елин Стоянов ${PH} Еконт Елин Пелин`], ['Елена Троянова', `Елена Троянова ${PH} Еконт Троян`], ['Роман Иванов', `Роман Иванов ${PH} Еконт София Люлин`],
  // ... and towns that stay towns
  ['Мария', `Мария Варна Чайка ${PH}`], ['Мария', `Мария Шипка ${PH}`], ['Иван', `Иван ${PH} Троян`], ['Мария Иванова', `Мария Иванова ${PH} гр. Шипка`], ['Мария Иванова', `${PH} Мария Иванова Варна Чайка`], ['Иван Петров', `Иван Петров ${PH} гара Искър София`], ['Иван Петров', `Иван Петров, София Искър, ${PH}`],
  ['Иван Петров', `Еконт София Гара Искър Иван Петров ${PH}`], ['Мария', `Мария София ${PH} Еконт Младост 1`], ['Мария', `Мария Варна ${PH} офис Чайка`], ['Мария Иванова', `Еконт Радомир, Мария Иванова, ${PH}`], ['Мария Иванова', `Мария Иванова, Радомир, ${PH}`], ['Мария', `Мария Пловдив, ${PH}, Еконт Тракия, изпращам от София`],
  // namesakes of streets
  ['Христо Ботев', `Христо Ботев ${PH} Еконт Варна Чайка`], ['Христо Ботев', `христо ботев, ${PH}, еконт варна чайка`], ['Васил Левски', `Васил Левски, ${PH}, Еконт Варна Чайка`],
  // chats
  ['Мария', `мария ${PH} еконт варна чайка`], ['Мария', `здравейте, казвам се мария, телефон ${PH}, еконт варна`], ['Мая', `мая, ${PH}, варна чайка`], ['Иван Петров', `здр може ли 1 бр за иван петров ${PH} офис чайка варна`], ['Иван Петров', `иван петров еконт варна чайка ${PH}`], ['Мария', `МАРИЯ ${PH} ЕКОНТ ВАРНА ЧАЙКА`],
  ['Мария Иванова', `наложен 45 лв мария иванова ${PH} офис русе дружба`], ['Стефка Илиева', `добър ден искам да поръчам два броя. стефка илиева ${PH} еконт хасково орфей благодаря`], ['Мария', `${PH}, Еконт Варна Чайка. Благодаря, Мария`], ['Роза Стоянова', `роза стоянова ${PH} еконт варна`], ['Ivan Petrov', `ivan petrov ${PH} ekont varna chaika`],
];
// ---------- 3 ----------
const NOBODY = [
  `здравейте искам да поръчам детска тениска ${PH} еконт варна чайка`, `искам книга на иван вазов ${PH} еконт варна чайка`, `може ли с преглед, светла рокля, ${PH}, еконт варна`, `цвят: малина, ${PH}, еконт варна`, `тениска мартин ${PH} еконт русе`, `${PH} еконт варна чайка, искам ги до петък`,
  `${PH}\nеконт софия младост 4\nдамска чанта виктория`, `мила, искам роза, ${PH}, еконт варна`, `за жена ми ${PH} еконт варна`, `готова поръчка ${PH} еконт варна`, `добър ден, ${PH}, еконт софия васил левски`, `${PH} еконт софия христо ботев`, `Здравейте! Искам да поръчам. ${PH} Еконт Варна Чайка`,
  `${PH}, София, Надежда`, `${PH}, еконт софия, жк надежда 2`, `Еконт София Христо Ботев ${PH}`, `ЕКОНТ ВАРНА ЧАЙКА ${PH}`, `ИСКАМ 2 БРОЯ ${PH} ЕКОНТ ВАРНА`, `ТЕНИСКА ДЕТСКА ${PH} ЕКОНТ ВАРНА`, `${PH} до офис на еконт в троян`, `искам парфюм ангел ${PH} еконт варна`, `ул. иван вазов 12 варна ${PH}`,
  `бул. васил левски 5, ${PH}, софия`, `еконт пловдив бул. христо ботев ${PH}`, `училище христо ботев, ${PH}, еконт лом`, `119 купени в българия, частно лице\n${PH}\nеконт радомир`, `НП 110 €, преглед и тест ${PH} Еконт Радомир`,
];

(async () => {
  let n = 0, right = 0; const wrongOffice = [];
  for (const [form, f] of Object.entries(FORMS)) {
    let k = 0, first = '';
    for (let i = 0; i < NAMES.length; i++) for (let j = 0; j < PLACES.length; j++) {
      const text = f(NAMES[i], '08881' + String(10000 + i * 10 + j), PLACES[j]);
      const r = await M.parseSingle(text, { loadOffices: load }), got = r.parsed ? r.parsed.recipientName : r.code;
      n++;
      if (got === NAMES[i]) { k++; right++; } else first = first || JSON.stringify(text) + ' -> ' + JSON.stringify(got);
      if (r.sure && !r.candidates[0].name.includes(PLACES[j].replace(/ \d{3}$/, ''))) wrongOffice.push(text + ' -> ' + r.candidates[0].name);
    }
    const all = NAMES.length * PLACES.length;
    // (a first name alone at the very end, after the office, is left to the seller)
    ok(form + ': ' + k + ' of ' + all, k >= all * (form === 'phone office name' ? 0.85 : 0.95), first);
  }
  ok(`the name in ${right} of ${n}, at least 99%`, right >= n * 0.99);
  ok('the office next to it never wrong', !wrongOffice.length, wrongOffice.slice(0, 3).join(' | '));
  for (const [want, text] of WRITTEN) { const got = nameOf(text); if (got !== want) ok('name ' + JSON.stringify(text), false, 'want ' + want + ', got ' + JSON.stringify(got)); }
  ok('names that are also towns, streets and words (' + WRITTEN.length + ')', WRITTEN.every(([w, t]) => nameOf(t) === w));
  for (const text of NOBODY) { const got = nameOf(text); if (got) ok('no name in ' + JSON.stringify(text), false, 'made up ' + got); }
  ok('no name is made up (' + NOBODY.length + ' messages without one)', NOBODY.every((t) => !nameOf(t)));
  // In a paste, a name in small letters on a line of its own goes with the phone under it.
  const two = P.splitBatch('мария костадинова\n00359895181540\nЕконт Варна\n20 лв\n\nцветелина маринова\n(0885) 189 463\nЕконт Шумен\n30лв').map((c) => P.parseMessage(c).recipientName);
  ok('two orders in small letters', two.join() === 'Мария Костадинова,Цветелина Маринова', two.join());
  // Long pastes stay quick.
  const big = Array.from({ length: 1300 }, (_, i) => 'иван петров 0888' + (100000 + i) + ' еконт варна чайка, искам го с преглед').join('\n').slice(0, 80000);
  const t0 = Date.now(); P.splitBatch(big); P.parseMessage('мария '.repeat(3300)); const took = Date.now() - t0;
  ok('80 000 characters split in ' + took + ' ms', took < 1500);

  console.log(results.join('\n'));
  const fail = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('RESULT suite=names runtime=node pass=' + (results.length - fail) + ' fail=' + fail + ' secs=' + Math.round((Date.now() - started) / 1000));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error('CRASH', e); process.exit(1); });
