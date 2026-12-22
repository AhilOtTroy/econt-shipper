// The monthly report: Econt's own records for one month, turned into five numbers.
// Shared by the browser and Node (tests).
//
// The relay passes Econt's replies through unread, as it does for tracking:
//   getMyAWB (paged)  -> the waybills created that month
//   PaymentReport     -> the cash-on-delivery money Econt paid out that month
// Amounts are summed in euro; a leva amount is converted at the fixed rate.
//
// Browser: a plain <script>, sets window.EcontReport. Node: require() it.
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.EcontReport = api;
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const BGN_PER_EUR = 1.95583;
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
// "€", "EUR", "евро" -> euro; "лв", "BGN" -> leva; nothing -> euro (Econt's currency since 2026).
const toEur = (amount, cur) => (/^(bgn|лв\.?|лева)$/i.test(String(cur || '').trim()) ? amount / BGN_PER_EUR : amount);
const round2 = (n) => Math.round(n * 100) / 100;
const CANCELLED_RE = /анулир|cancel/i;
const RETURNED_RE = /върн|отказ|return|refus/i;

// One page of getMyAWB: { results: [...], totalPages }.
function awbPage(raw) {
  const list = raw && Array.isArray(raw.results) ? raw.results : [];
  return { list, totalPages: Math.max(1, Number(raw && raw.totalPages) || 1) };
}

// All the month's shipments -> { n, cod, ship, ret }.
function sumShipments(list) {
  const out = { n: 0, cod: 0, ship: 0, ret: 0 };
  for (const s of list || []) {
    if (!s) continue;
    const status = String(s.status || s.shortDeliveryStatus || '');
    if (CANCELLED_RE.test(status)) continue;
    out.n++;
    out.cod += toEur(num(s.cdAmount), s.cdCurrency);
    if (String(s.courierServiceMasterPayer || '').toLowerCase() === 'sender') out.ship += toEur(num(s.courierServiceAmount), s.courierServiceCurrency);
    if (RETURNED_RE.test(status)) out.ret++;
  }
  out.cod = round2(out.cod); out.ship = round2(out.ship);
  return out;
}

// PaymentReport -> the money paid out to the seller that month.
function sumPayments(raw) {
  const rows = raw && Array.isArray(raw.PaymentReportRows) ? raw.PaymentReportRows : [];
  let paid = 0;
  for (const r of rows) if (r) paid += toEur(num(r.amount), r.currency);
  return round2(paid);
}

// "2026-03" -> { from: "2026-03-01", to: "2026-03-31" }
function monthRange(key) {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

// A saved month is kept as final once it was loaded 45+ days after it ended:
// returns and payouts can still arrive in the weeks after a month closes.
function isFinal(key, loadedAt) {
  const [y, m] = key.split('-').map(Number);
  return loadedAt - Date.UTC(y, m, 1) >= 45 * 86400000;
}

function total(months) {
  const t = { n: 0, cod: 0, paid: 0, ship: 0, ret: 0 };
  for (const m of months) if (m) for (const k of Object.keys(t)) t[k] += m[k] || 0;
  t.cod = round2(t.cod); t.paid = round2(t.paid); t.ship = round2(t.ship);
  return t;
}

return { BGN_PER_EUR, toEur, awbPage, sumShipments, sumPayments, monthRange, isFinal, total };
}));
