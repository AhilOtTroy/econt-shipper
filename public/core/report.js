// The report: Econt's own records per month, kept per parcel, and summed when shown.
// Shared by the browser and Node (tests/report.js).
//
// Two Econt lists go into it, both handed over unread by the relay:
//   getMyAWB (paged)  the waybills created in a month, with their cash on delivery
//   PaymentReport     the money Econt paid out in a month, a row per parcel (`num` is
//                     its waybill number)
// Econt's list of waybills is not complete: a parcel can be paid out and not be in it, and
// for some months it comes back empty. So every payout is matched to a listed waybill by
// its number, and those without one are looked up by number (getShipmentStatuses) and
// added to the month they were created in.
//
// What is kept, per account:
//   { m: { 'YYYY-MM': { at, n, s: { number: [cod, ship, state] }, p: { number: amount }, o } },
//     x: { number: ['YYYY-MM', cod, ship] | 'earlier number' | 0 } }
//   m.n    rows Econt listed for the month, cancelled ones included
//   m.s    its waybills; state 0 = sent, 1 = returned, 2 = not handed over yet
//   m.p    paid out that month, per parcel; m.o = paid out for something else (a transfer)
//   x      what a payout with no listed waybill turned out to be: a parcel; a listed
//          waybill that Econt gave a new number; 0 = Econt does not know the number
// Amounts are in euro; a leva amount is converted at the fixed rate.
//
// Browser: a plain <script>, sets window.EcontReport. Node: require() it.
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.EcontReport = api;
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const BGN_PER_EUR = 1.95583, DAY = 86400000;
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
// "€", "EUR", "евро" -> euro; "лв", "BGN" -> leva; nothing -> euro (Econt's currency since 2026).
const toEur = (amount, cur) => (/^(bgn|лв\.?|лева)$/i.test(String(cur || '').trim()) ? amount / BGN_PER_EUR : amount);
const round2 = (n) => Math.round(n * 100) / 100;
const CANCELLED_RE = /анулир|cancel/i;
const RETURNED_RE = /върн|връщ|отказ|return|refus/i;
const WAITING_RE = /очаква предаване|awaiting/i;
const TRANSFER_RE = /transfer|превод/i;
// A waybill not handed over to Econt this long after it was made was never sent.
const NEVER_SENT_MS = 10 * DAY;

const pad = (n) => String(n).padStart(2, '0');
// Epoch milliseconds (Econt's usual form) or a date text; 0 = none.
function ms(v) {
  const t = typeof v === 'number' ? v : /^\d+$/.test(String(v || '')) ? Number(v) : Date.parse(v || '');
  return t > 0 ? t : 0;
}
// The month a moment falls in, in Bulgaria.
let SOFIA = null;
function monthOf(t) {
  t = ms(t);
  if (!t) return '';
  try {
    SOFIA = SOFIA || new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit' });
    const p = {}; for (const x of SOFIA.formatToParts(new Date(t))) p[x.type] = x.value;
    if (/^\d{4}$/.test(p.year) && /^\d{2}$/.test(p.month)) return p.year + '-' + p.month;
  } catch (e) { /* a browser without time zones: two hours ahead of UTC is close enough */ }
  const d = new Date(t + 2 * 3600000);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1);
}
// "2026-03" -> { from: "2026-03-01", to: "2026-03-31" }
function monthRange(key) {
  const [y, m] = key.split('-').map(Number);
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}
// A month loaded 45+ days after it ended is final: returns and payouts can still arrive
// in the weeks after a month closes.
function isFinal(key, loadedAt) {
  const [y, m] = key.split('-').map(Number);
  return loadedAt - Date.UTC(y, m, 1) >= 45 * DAY;
}

// One page of getMyAWB: { results: [...], totalPages }.
function awbPage(raw) {
  const list = raw && Array.isArray(raw.results) ? raw.results : [];
  return { list, totalPages: Math.max(1, Number(raw && raw.totalPages) || 1) };
}
const phone9 = (v) => String(v || '').replace(/\D/g, '').slice(-9);
// A month's waybills by number. Cancelled ones, ones never handed over and ones sent to the
// seller (`me`: their own phone) are not parcels of theirs.
function waybills(list, now, me) {
  const out = {};
  for (const r of list || []) {
    const id = String((r && r.shipmentNumber) || '').trim();
    if (!id) continue;
    const status = String(r.status || r.shortDeliveryStatus || '');
    if (CANCELLED_RE.test(status)) continue;
    if (phone9(me).length === 9 && phone9(r.receiverPhone) === phone9(me)) continue;
    const waiting = WAITING_RE.test(status) && !r.acceptedDate;
    if (waiting && ms(r.createdDate) && now - ms(r.createdDate) > NEVER_SENT_MS) continue;
    const mine = String(r.courierServiceMasterPayer || '').toLowerCase() === 'sender';
    out[id] = [round2(toEur(num(r.cdAmount), r.cdCurrency)), mine ? round2(toEur(num(r.courierServiceAmount), r.courierServiceCurrency)) : 0, RETURNED_RE.test(status) ? 1 : waiting ? 2 : 0];
  }
  return out;
}
// A month's payouts: { p: { number: amount }, o: other money }.
function payouts(raw) {
  const p = {}; let o = 0;
  for (const r of (raw && Array.isArray(raw.PaymentReportRows) ? raw.PaymentReportRows : [])) {
    if (!r) continue;
    const id = String(r.num == null ? '' : r.num).trim(), amount = toEur(num(r.amount), r.currency);
    if (!id || TRANSFER_RE.test(String(r.type || ''))) o += amount; else p[id] = (p[id] || 0) + amount;
  }
  for (const id in p) p[id] = round2(p[id]);
  return { p, o: round2(o) };
}
// A month as loaded now, on top of what was kept before. Econt may stop listing old
// waybills, so a closed month keeps what it had unless Econt now says otherwise; an open
// one is taken as Econt has it now.
function month(list, pay, now, key, old, me) {
  list = list || [];
  const { p, o } = payouts(pay), m = { at: now, n: list.length, s: waybills(list, now, me), p, o };
  if (!old || !(isFinal(key, now) || (!m.n && old.n))) return m;
  const seen = new Set(list.map((r) => String((r && r.shipmentNumber) || '').trim()));
  for (const id in old.s) if (!seen.has(id) && old.s[id][2] !== 2) m.s[id] = old.s[id];
  m.p = Object.assign({}, old.p, p); m.n = Math.max(m.n, old.n || 0); m.o = Math.max(o, old.o || 0);
  return m;
}

const emptyAccount = () => ({ m: {}, x: {} });
const listed = (acc) => { const all = new Set(); for (const k in acc.m) for (const id in acc.m[k].s) all.add(id); return all; };
// Payouts of these months whose parcel is still unknown.
function untraced(acc, keys) {
  const all = listed(acc), out = [];
  for (const k of keys) for (const id in ((acc.m[k] && acc.m[k].p) || {})) if (!all.has(id) && !(id in acc.x) && !out.includes(id)) out.push(id);
  return out;
}
// What Econt's status says about parcels looked up by number. `statuses` maps a number to
// its status (null = Econt does not know it). Fills acc.x for `ids`; returns the earlier
// numbers that have to be looked up first (a parcel sent on to another office gets a new
// waybill, which names the one before it).
function trace(acc, ids, statuses) {
  const all = listed(acc), more = [];
  for (const id of ids) {
    let first = statuses[id], root = '', wait = false;
    if (!first) { acc.x[id] = 0; continue; }
    const been = new Set([id]);
    for (;;) {
      const prev = String(first.previousShipmentNumber || '').trim();
      if (!prev || been.has(prev)) break;
      been.add(prev);
      if (all.has(prev)) { root = prev; break; }
      if (!(prev in statuses)) { more.push(prev); wait = true; break; }
      if (!statuses[prev]) break;
      first = statuses[prev];
    }
    if (wait) continue;
    if (root) { acc.x[id] = root; continue; }
    const s = statuses[id], ev = (first.trackingEvents || []).find((e) => e && e.destinationType === 'prepared');
    const cod = toEur(num(s.cdCollectedAmount), s.cdCollectedCurrency) || toEur(num(s.cdPaidAmount), s.cdPaidCurrency);
    acc.x[id] = [monthOf(first.createdTime) || monthOf(ev && ev.time) || monthOf(first.sendTime), round2(cod), round2(toEur(num(s.senderDueAmount), s.currency))];
  }
  return more;
}

// The numbers of each month: { n, cod, paid, ship, ret, min, found }.
//   cod    what its parcels sold for: the cash on delivery, or what Econt paid out for
//          them when that is more. A returned parcel sold nothing.
//   min    Econt listed no waybills for it, so there may be more parcels than these
//   found  parcels that came from payouts only
function sums(acc, keys) {
  const all = listed(acc), paid = {}, month1 = {}, out = {}, extra = {};
  let known = 0;
  for (const k of Object.keys(acc.m).sort()) for (const id in acc.m[k].p) {
    // A payout under a new number belongs to the waybill the seller made.
    const x = acc.x[id], own = typeof x === 'string' && all.has(x) ? x : id;
    paid[own] = (paid[own] || 0) + acc.m[k].p[id];
    month1[own] = month1[own] || k;
    if (all.has(own) || x) known++;
  }
  for (const id in acc.x) {
    const x = acc.x[id];
    if (typeof x === 'string' || all.has(id)) continue;
    // A number Econt does not know is still a parcel it paid for, unless no payout at all
    // carries a waybill number we know (then the numbers mean something else).
    if (!x && !(known && paid[id])) continue;
    const k = (x && x[0]) || month1[id];
    if (k) (extra[k] = extra[k] || []).push([Math.max((x && x[1]) || 0, paid[id] || 0), (x && x[2]) || 0]);
  }
  for (const k of keys) {
    const m = acc.m[k], more = extra[k] || [];
    if (!m) { out[k] = null; continue; }
    const r = { n: more.length, cod: 0, paid: m.o || 0, ship: 0, ret: 0, min: !m.n && (more.length > 0 || Object.keys(m.p).length > 0), found: more.length };
    for (const id in m.s) {
      const [cod, ship, state] = m.s[id], got = paid[id] || 0;
      r.n++; r.ship += ship;
      if (state === 1 && !(got > 0)) r.ret++; else r.cod += Math.max(cod, got);
    }
    for (const [cod, ship] of more) { r.cod += cod; r.ship += ship; }
    for (const id in m.p) r.paid += m.p[id];
    for (const f of ['cod', 'paid', 'ship']) r[f] = round2(r[f]);
    out[k] = r;
  }
  return out;
}
function total(months) {
  const t = { n: 0, cod: 0, paid: 0, ship: 0, ret: 0, min: false, found: 0 };
  for (const m of months) if (m) { for (const k of ['n', 'cod', 'paid', 'ship', 'ret', 'found']) t[k] += m[k] || 0; t.min = t.min || m.min; }
  for (const f of ['cod', 'paid', 'ship']) t[f] = round2(t[f]);
  return t;
}

return { BGN_PER_EUR, toEur, monthOf, monthRange, isFinal, awbPage, waybills, payouts, month, emptyAccount, untraced, trace, sums, total };
}));
