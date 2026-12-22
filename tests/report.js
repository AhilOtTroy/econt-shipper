'use strict';

// The report's sums (public/core/report.js), on Econt replies in Econt's own shape.
//
//   node tests/report.js

const path = require('path');
const R = require(path.join(__dirname, '..', 'public/core/report.js'));

const started = Date.now(), results = [];
const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? ' :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));

const NOW = Date.UTC(2026, 11, 22, 10);
const day = (m, d) => Date.UTC(2026, m - 1, d, 9);
const awb = (id, m, d, cod, more) => Object.assign({ shipmentNumber: String(id), senderName: 'Магазин', status: 'Доставена', createdDate: day(m, d), acceptedDate: day(m, d) + 3600000, cdAmount: cod, courierServiceAmount: 5, courierServiceMasterPayer: 'receiver', receiverPhone: '0888100001', cdCurrency: cod ? '€' : '', courierServiceCurrency: '€' }, more || {});
const pay = (...rows) => ({ PaymentReportRows: rows.length ? rows.map(([num, amount, more]) => Object.assign({ num, type: 'CD', payType: 'bank', payDate: day(8, 20), amount, currency: '€', createdTime: day(8, 1) }, more || {})) : null });
const account = (months) => { const acc = R.emptyAccount(); for (const [k, list, p] of months) acc.m[k] = R.month(list, p, NOW, k, null, '0888999999'); return acc; };
const status = (m, d, more) => Object.assign({ createdTime: day(m, d), cdCollectedAmount: 0, cdCollectedCurrency: '€', cdPaidAmount: 0, senderDueAmount: 0, currency: '€', previousShipmentNumber: null, trackingEvents: [] }, more || {});
const one = (acc, k) => R.sums(acc, [k])[k];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- one month's list ----------
{ const acc = account([['2026-08', [
    awb(1, 8, 2, 100), awb(2, 8, 3, 50, { status: 'Анулирана преди изпращане' }), awb(3, 8, 4, 40, { status: 'Върната на подателя' }), awb(4, 8, 5, 30, { status: 'Връща се към подателя' }),
    awb(5, 8, 6, 19.5583, { cdCurrency: 'лв.' }), awb(6, 8, 7, 0, { courierServiceMasterPayer: 'sender' }), awb(7, 8, 8, 70, { status: 'Очаква предаване към Еконт', acceptedDate: null }), awb(8, 8, 9, 60, { receiverPhone: '+359888999999' }), awb(1, 8, 2, 100),
  ], pay([1, 100], [5, 10])]]), m = one(acc, '2026-08');
  ok('cancelled, never sent and sent to the seller are left out; a row listed twice counts once', m.n === 5, m);
  ok('turnover without the returned ones, leva turned into euro', m.cod === 110 && m.ret === 2, m);
  ok('delivery only when the seller pays it', m.ship === 5, m);
  ok('paid out', m.paid === 110 && !m.min && m.found === 0, m); }
{ const acc = account([]); acc.m['2026-12'] = R.month([awb(1, 12, 20, 80, { status: 'Очаква предаване към Еконт', acceptedDate: null })], pay(), NOW, '2026-12');
  ok('a waybill made two days ago and not handed over yet counts', one(acc, '2026-12').n === 1 && one(acc, '2026-12').cod === 80); }

// ---------- payouts whose parcel Econt does not list ----------
{ const acc = account([['2026-08', [awb(1, 8, 2, 100), awb(2, 8, 3, 50)], pay([1, 100], [2, 50], [900, 5063])], ['2026-07', [awb(11, 7, 9, 33)], pay()]]);
  ok('the parcel is asked for by its number', same(R.untraced(acc, ['2026-08', '2026-07']), ['900']), R.untraced(acc, ['2026-08', '2026-07']));
  ok('before it is found: paid out more than sold', one(acc, '2026-08').cod === 150 && one(acc, '2026-08').paid === 5213);
  ok('nothing else to look up first', same(R.trace(acc, ['900'], { 900: status(8, 14, { cdCollectedAmount: 5063 }) }), []));
  const m = one(acc, '2026-08');
  ok('found: in the month it was made, with its amount', m.n === 3 && m.cod === 5213 && m.found === 1 && !m.min, m);
  ok('not asked for again', !R.untraced(acc, ['2026-08', '2026-07']).length);
  // Later the list of that month does hold it: counted once.
  acc.m['2026-08'] = R.month([awb(1, 8, 2, 100), awb(2, 8, 3, 50), awb(900, 8, 14, 5063)], pay([1, 100], [2, 50], [900, 5063]), NOW, '2026-08', acc.m['2026-08']);
  ok('listed after all: counted once', one(acc, '2026-08').n === 3 && one(acc, '2026-08').cod === 5213 && one(acc, '2026-08').found === 0, one(acc, '2026-08')); }
{ // Made in July, paid out in August.
  const acc = account([['2026-08', [awb(1, 8, 2, 100)], pay([901, 70])], ['2026-07', [awb(11, 7, 9, 33)], pay()]]);
  R.trace(acc, ['901'], { 901: status(7, 31, { cdPaidAmount: 70, cdPaidCurrency: 'EUR' }) });
  ok('counted in the month it was made, the money in the month it came', one(acc, '2026-07').cod === 103 && one(acc, '2026-07').n === 2 && one(acc, '2026-08').cod === 100 && one(acc, '2026-08').paid === 70, R.sums(acc, ['2026-07', '2026-08'])); }
{ // A month Econt lists nothing for.
  const acc = account([['2026-03', [], pay([1, 20], [2, 30])], ['2026-08', [awb(5, 8, 1, 10)], pay([5, 10])]]);
  ok('no list, money came: unknown yet, not zero', one(acc, '2026-03').min && one(acc, '2026-03').n === 0 && one(acc, '2026-03').paid === 50, one(acc, '2026-03'));
  R.trace(acc, ['1', '2'], { 1: status(3, 2, { cdCollectedAmount: 20 }), 2: status(3, 9, { cdCollectedAmount: 30 }) });
  ok('its parcels come from the payouts, "at least"', one(acc, '2026-03').min && one(acc, '2026-03').n === 2 && one(acc, '2026-03').cod === 50, one(acc, '2026-03'));
  const t = R.total([one(acc, '2026-03'), one(acc, '2026-08')]);
  ok('the year is then "at least" too', t.min && t.n === 3 && t.cod === 60 && t.paid === 60 && t.found === 2, t); }
{ // Listed, but without its cash on delivery.
  const acc = account([['2026-08', [awb(1, 8, 2, 0)], pay([1, 5063])]]);
  ok('listed with no amount but paid out: the money counts as sold', one(acc, '2026-08').cod === 5063 && one(acc, '2026-08').n === 1); }
{ // Econt gave the parcel a new number (sent on to another office), the payout carries it.
  const acc = account([['2026-08', [awb(1, 8, 2, 100), awb(2, 8, 3, 25)], pay([700, 100])]]);
  ok('a new number names the one before it', same(R.trace(acc, ['700'], { 700: status(8, 9, { cdCollectedAmount: 100, previousShipmentNumber: '699' }) }), ['699']) && !('700' in acc.x), acc.x);
  R.trace(acc, ['700'], { 700: status(8, 9, { cdCollectedAmount: 100, previousShipmentNumber: '699' }), 699: status(8, 5, { previousShipmentNumber: '1' }) });
  ok('one sale, counted once', acc.x['700'] === '1' && one(acc, '2026-08').n === 2 && one(acc, '2026-08').cod === 125 && one(acc, '2026-08').paid === 100, one(acc, '2026-08'));
  const loop = account([['2026-08', [], pay([5, 10])]]);
  ok('numbers that name each other end', same(R.trace(loop, ['5'], { 5: status(8, 1, { previousShipmentNumber: '6', cdCollectedAmount: 10 }), 6: status(8, 1, { previousShipmentNumber: '5' }) }), []) && one(loop, '2026-08').n === 1, loop.x);
  const back = account([['2026-08', [awb(1, 8, 2, 100, { status: 'Върната' })], pay([700, 100])]]);
  R.trace(back, ['700'], { 700: status(8, 9, { previousShipmentNumber: '1' }) });
  ok('marked returned, but paid out under the new number: sold', one(back, '2026-08').cod === 100 && one(back, '2026-08').ret === 0, one(back, '2026-08')); }
{ // Econt does not know the number.
  const acc = account([['2026-08', [awb(1, 8, 2, 100)], pay([1, 100], [902, 45])]]);
  R.trace(acc, ['902'], { 902: null });
  ok('a number Econt does not know, among ones we know: a parcel of the month it was paid', one(acc, '2026-08').n === 2 && one(acc, '2026-08').cod === 145, one(acc, '2026-08'));
  const odd = account([['2026-08', [awb(1, 8, 2, 100)], pay([31, 100], [32, 45])]]);
  R.trace(odd, ['31', '32'], { 31: null, 32: null });
  ok('no payout number is a waybill: nothing is added to the sales', one(odd, '2026-08').n === 1 && one(odd, '2026-08').cod === 100 && one(odd, '2026-08').paid === 145, one(odd, '2026-08')); }
{ const acc = account([['2026-08', [awb(1, 8, 2, 100)], pay([1, 60], [1, 40], [77, 500, { type: 'MONEY_TRANSFER' }], [null, 3])]]);
  ok('paid in two parts is one parcel; a money transfer is money, not a parcel', one(acc, '2026-08').paid === 603 && one(acc, '2026-08').cod === 100 && !R.untraced(acc, ['2026-08']).length, one(acc, '2026-08')); }

// ---------- a month loaded again ----------
{ const first = R.month([awb(1, 8, 2, 100), awb(2, 8, 3, 50), awb(3, 8, 30, 20, { status: 'Очаква предаване към Еконт', acceptedDate: null })], pay([1, 100]), day(9, 1), '2026-08');
  ok('kept as it was on 1 September', Object.keys(first.s).length === 3 && first.s['3'][2] === 2, first.s);
  const open = R.month([awb(1, 8, 2, 100)], pay([1, 100]), day(9, 5), '2026-08', first);
  ok('still open: taken as Econt has it now', same(Object.keys(open.s), ['1']), open.s);
  const gone = R.month([], pay([1, 100]), day(9, 5), '2026-08', first);
  ok('still open, but the list came back empty: kept', same(Object.keys(gone.s), ['1', '2']) && gone.n === 3, gone);
  const closed = R.month([awb(2, 8, 3, 50, { status: 'Анулирана' })], pay(), NOW, '2026-08', first);
  ok('closed: what Econt no longer lists stays, what it now calls cancelled goes, never handed over goes', same(Object.keys(closed.s), ['1']) && closed.p['1'] === 100 && closed.n === 3, closed); }
ok('final 45 days after the month ended', !R.isFinal('2026-10', Date.UTC(2026, 11, 14)) && R.isFinal('2026-10', Date.UTC(2026, 11, 16)));

// ---------- dates and odd input ----------
ok('months by Bulgarian time', R.monthOf(Date.UTC(2026, 7, 31, 21, 30)) === '2026-09' && R.monthOf(Date.UTC(2026, 11, 31, 21, 59)) === '2026-12' && R.monthOf(Date.UTC(2026, 11, 31, 22, 1)) === '2027-01' && R.monthOf('2026-03-05') === '2026-03' && R.monthOf(null) === '' && R.monthOf(0) === '', [R.monthOf(Date.UTC(2026, 7, 31, 21, 30)), R.monthOf(Date.UTC(2026, 11, 31, 21, 59))]);
ok('the days of a month', same(R.monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' }) && R.monthRange('2026-12').to === '2026-12-31');
{ const acc = account([]); R.trace(acc, ['8'], { 8: { cdCollectedAmount: '12,50', trackingEvents: [{ destinationType: 'prepared', time: day(4, 4) }] } });
  ok('no creation time: the "prepared" event, then the sending', acc.x['8'][0] === '2026-04' && acc.x['8'][1] === 12.5, acc.x);
  R.trace(acc, ['9'], { 9: { cdCollectedAmount: 5, sendTime: day(5, 5) } }); ok('... then the sending', acc.x['9'][0] === '2026-05'); }
{ let threw = ''; for (const bad of [null, undefined, {}, [], 'x', 5, { results: 5 }, { results: [null, 5, {}] }, { PaymentReportRows: [null, 5, {}] }]) try { const pg = R.awbPage(bad); R.month(pg.list, bad, NOW, '2026-08'); } catch (e) { threw += e.message + ' '; }
  ok('odd replies do not throw', !threw, threw);
  ok('pages', R.awbPage({ results: [], totalPages: 7 }).totalPages === 7 && R.awbPage({ results: [] }).totalPages === 1); }
ok('a month not loaded yet', R.sums(R.emptyAccount(), ['2026-08'])['2026-08'] === null && R.total([null]).n === 0);

console.log(results.join('\n'));
const fail = results.filter((r) => r.startsWith('FAIL')).length;
console.log('RESULT suite=report runtime=node pass=' + (results.length - fail) + ' fail=' + fail + ' secs=' + Math.round((Date.now() - started) / 1000));
process.exit(fail ? 1 : 0);
