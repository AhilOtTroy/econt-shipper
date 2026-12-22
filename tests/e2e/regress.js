'use strict';

// Regression suite for the create guards (ported from tests/e2e/legacy/test2.js):
// frozen editor while a create waits, batch not swapped mid-run, no-COD consent
// scoped to the named rows and one run, no create from the Parcels tab, double
// click and key repeat, lost replies kept as "unclear" across a reload and into a
// batch, unclear editor create from a batch row, global paste vs an open preview,
// language switch mid-run, tracking details offline, demo badge on a phone,
// forget-this-device.
//
// Updated for the current app: the confirm counts only for a click more than
// 700 ms after the one that armed it; rows are named "ред 1" in the consent
// message; a bare number with no currency is not COD (amounts say "лв"); names are
// written in full ("Рая Маринова"): the parser takes no one-letter surname
// ("Рая М"), so such a row has no name.
//
//   APP_URL=... MOCK_URL=... NODE_PATH=$(npm root -g) node tests/e2e/regress.js

const { suite, mock, launch, account, fresh, parse } = require('./lib');

const { ok, finish } = suite('regress');
const state = () => mock.state();
const idle = (p, ms) => p.waitForFunction(() => !$('batchCreateBtn').hasAttribute('aria-busy'), null, { timeout: ms || 15000 });

(async () => {
  await mock.reset();
  const b = await launch();
  // A. Editor frozen during create wait; paste blocked; summary from sent data.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888100001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(600);
    await p.evaluate(() => { LAST_OK = 0; });
    p.faults.set({ '/api/ping': 2 });
    await p.click('#createBtn'); await p.waitForTimeout(300);
    ok('A editor inert during wake', await p.evaluate(() => $('preview').inert === true));
    const applied = await p.evaluate(async () => { $('msg').value = 'Георги Иванов 0899100002 Варна офис Чайка'; return doParse(); });
    ok('A parse blocked during create', applied === false);
    await p.waitForSelector('#result:not(.hide)', { timeout: 20000 });
    ok('A summary is the sent customer', (await p.textContent('#resultSummary')).includes('Мария'), await p.textContent('#resultSummary'));
    ok('A editor unfrozen after', await p.evaluate(() => $('preview').inert === false));
    p.faults.set({}); ok('A no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }
  // B. Batch: paste during wake must not swap the batch.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Петър Колев 0888200001 Варна офис Чайка 10 лв\n\nАна Димитрова 0899200002 Пловдив офис Център 20 лв');
    await p.waitForSelector('#batch:not(.hide)');
    await p.evaluate(() => { LAST_OK = 0; }); p.faults.set({ '/api/ping': 2 });
    const s0 = await state();
    await p.click('#batchCreateBtn'); await p.waitForTimeout(300);
    const swapped = await p.evaluate(async () => { $('msg').value = 'Х Y 0877200003 Варна офис Чайка 5\n\nZ W 0877200004 Варна офис Чайка 6\n\nQ R 0877200005 Варна офис Чайка 7'; return doParse(); });
    ok('B parse blocked during batch wake', swapped === false);
    await idle(p, 25000);
    const s1 = await state();
    const phones = (s1.createdLabels || []).slice((s0.createdLabels || []).length).map((x) => x.phone);
    ok('B created the confirmed batch only', phones.length === 2 && phones.every((x) => /08882|08992/.test(x)), phones.join(','));
    p.faults.set({}); await p.context().close(); }
  // C. Batch no-COD consent is scoped to the named rows and one run.
  { const p = await fresh(b, { cod: true });
    await parse(p, 'Мира Антонова 0888300001 Варна офис Чайка\n\nНели Борисова 0899300002 Пловдив офис Център 40 лв\n\nОля Василева 0877300003 Варна офис Чайка');
    await p.waitForSelector('#batch:not(.hide)');
    await p.uncheck('.brow[data-i="2"] [data-f="on"]');
    await p.click('#batchCreateBtn'); await p.waitForTimeout(150);
    const msg1 = await p.textContent('#batchNoCodMsg');
    ok('C prompt names row 1 only', /ред 1\b/.test(msg1) && !/3/.test(msg1), msg1);
    ok('C focus on safe button', await p.evaluate(() => document.activeElement.id === 'batchNoCodFix'));
    await p.click('#batchNoCodGo');
    await idle(p, 10000);
    await p.check('.brow[data-i="2"] [data-f="on"]'); await p.waitForTimeout(100);
    ok('C re-ticked row shows no-COD', (await p.textContent('.brow[data-i="2"] [data-status]')).includes('без наложен'), await p.textContent('.brow[data-i="2"] [data-status]'));
    const s0 = await state();
    await p.click('#batchCreateBtn'); await p.waitForTimeout(300);
    ok('C asks again for row 3', await p.isVisible('#batchNoCodConfirm') && /ред 3\b/.test(await p.textContent('#batchNoCodMsg')), await p.textContent('#batchNoCodMsg'));
    ok('C nothing created without consent', (await state()).creates === s0.creates);
    await p.context().close(); }
  // D. Ctrl+Enter on the Parcels tab never creates.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888400001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    await p.click('#navParcels'); await p.waitForTimeout(300);
    const s0 = await state();
    await p.fill('#trackNumInput', '1234567890999'); await p.press('#trackNumInput', 'Control+Enter'); await p.waitForTimeout(500);
    ok('D no create from parcels tab', (await state()).creates === s0.creates);
    await p.context().close(); }
  // E. Duplicate: double-click and key repeat do not confirm.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888500001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)');
    await p.click('#newBtn'); await parse(p, 'Мария Петрова 0888500001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    const s0 = await state();
    await p.dblclick('#createBtn'); await p.waitForTimeout(400);
    ok('E dblclick does not create a duplicate', (await state()).creates === s0.creates);
    await p.focus('#pName'); await p.keyboard.down('Control'); await p.keyboard.down('Enter'); await p.keyboard.down('Enter'); await p.keyboard.up('Enter'); await p.keyboard.up('Control');
    await p.waitForTimeout(400);
    ok('E held Ctrl+Enter does not create', (await state()).creates === s0.creates);
    await p.waitForTimeout(800); await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)');
    ok('E deliberate second click creates', (await state()).creates === s0.creates + 1);
    await p.context().close(); }
  // F. Econt took the create but the reply was lost (socket cut) => unclear,
  // persisted across reload, blocks the batch too.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Стоян Петров 0888600001 Варна офис Чайка'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    const s0 = await state();
    await mock.control({ faults: { create: { mode: 'lost' } } });
    await p.click('#createBtn'); await p.waitForTimeout(1200);
    ok('F lost reply => unclear', (await p.textContent('#previewErr')).includes('Не стана ясно'), await p.textContent('#previewErr'));
    ok('F the waybill really exists at Econt', (await state()).creates === s0.creates + 1);
    await mock.control({ clearFaults: true });
    await p.reload(); await p.waitForFunction(() => typeof enterApp === 'function');
    await p.evaluate(async (cfg) => { SESSION.password = 'pw'; SESSION.pin = '1234'; CONFIG = cfg; enterApp(); }, account({ cod: false }));
    await parse(p, 'Стоян Петров 0888 600 001 Варна офис Чайка 12 лв'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    ok('F unclear survives reload + edits', await p.isVisible('#dupWarn') && (await p.textContent('#dupMsg')).includes('Не стана ясно'));
    await p.click('#clearBtn');
    await parse(p, 'Стоян Петров 0888600001 Варна офис Чайка 12 лв\n\nИва Колева 0899600002 Пловдив офис Център 30 лв');
    await p.waitForSelector('#batch:not(.hide)');
    const r0 = await p.$$eval('.brow', (els) => els.map((e) => e.querySelector('[data-f="on"]').checked + ':' + e.querySelector('[data-status]').textContent));
    ok('F batch row for unclear phone starts unticked', r0[0].startsWith('false:неясно'), r0.join(' | '));
    await p.context().close(); }
  // G. Editor create from a batch row with an unclear result marks that row.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Рая Маринова 0888700001 Варна офис Чайка 10 лв\n\nДеси Николова 0899700002 Пловдив офис Център 20 лв');
    await p.waitForSelector('#batch:not(.hide)');
    await p.click('.brow[data-i="0"] [data-f="edit"]'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    p.faults.set({ '/api/create': 1 });
    await p.click('#createBtn'); await p.waitForTimeout(800); p.faults.set({});
    await p.click('#backToBatchBtn'); await p.waitForTimeout(200);
    const row0 = await p.$eval('.brow[data-i="0"]', (e) => e.querySelector('[data-f="on"]').checked + ':' + e.querySelector('[data-status]').textContent);
    ok('G unclear editor create unticks its row', row0.startsWith('false:неясно'), row0);
    await p.context().close(); }
  // H. Global paste never replaces an open preview.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888800001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    await p.fill('#pName', 'Мария Петрова-Иванова'); await p.evaluate(() => document.activeElement.blur());
    await p.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', '0888 777 666'); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
    await p.waitForTimeout(500);
    ok('H open preview kept', (await p.inputValue('#pName')) === 'Мария Петрова-Иванова');
    await p.context().close(); }
  // I. Language switch mid batch run and result summary language.
  { const p = await fresh(b, { cod: false });
    await mock.control({ slowCreate: 600 });
    await parse(p, 'Рая Маринова 0888900001 Варна офис Чайка 10 лв\n\nДеси Николова 0899900002 Пловдив офис Център 20 лв');
    await p.waitForSelector('#batch:not(.hide)');
    await p.click('#batchCreateBtn'); await p.waitForTimeout(300);
    await p.click('#langEn');
    await idle(p, 10000);
    const sts = await p.$$eval('.brow [data-status]', (els) => els.map((e) => e.textContent));
    ok('I statuses in EN after mid-run switch', sts.every((x) => /^created: \d{13}$/.test(x)), sts.join(' | '));
    ok('I run button label in EN', !(/[а-я]/i.test(await p.textContent('#batchCreateBtn'))), await p.textContent('#batchCreateBtn'));
    await mock.control({ clearFaults: true }); await p.context().close(); }
  // J. Snapshot card details resolve when refresh fails.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888110001 Пловдив офис Център'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(500);
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)');
    await p.click('#navParcels'); await p.waitForTimeout(800); await p.click('#navNew');
    p.faults.set({ '/api/track': 99 });
    await p.evaluate(() => { const _f = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/track') ? Promise.reject(new TypeError('offline')) : _f(u, o)); Object.defineProperty(navigator, 'onLine', { get: () => false }); });
    await p.click('#navParcels'); await p.waitForTimeout(600);
    await p.click('.parcel >> nth=0 >> [data-toggle]');
    const det = await p.textContent('.parcel >> nth=0 >> [data-details]');
    ok('J details not stuck on loading', !det.includes('Зареждане'), det.slice(0, 80));
    p.faults.set({}); await p.context().close(); }
  // K. Demo badge on a 390px phone: no horizontal overflow.
  { const p = await fresh(b, { mode: 'demo', cod: false, context: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } });
    const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, en: Math.round(document.getElementById('langEn').getBoundingClientRect().right) }));
    ok('K demo topbar fits 390', m.sw <= m.iw && m.en <= m.iw, JSON.stringify(m));
    await p.context().close(); }
  // L. Forget keeps parcels and closes on lock.
  { const p = await fresh(b, { cod: false });
    await p.evaluate(() => addParcel({ number: '1999999999999', createdAt: Date.now(), mode: 'production' }));
    await p.click('#lockNowBtn'); await p.click('#forgetBtn');
    await p.evaluate(() => { $('lockPin').value = '1234'; }); await p.evaluate(() => tryUnlock(false)); await p.waitForTimeout(300);
    await p.click('#lockNowBtn'); await p.waitForTimeout(100);
    ok('L forget confirm closed on lock', !(await p.isVisible('#forgetConfirm')));
    await p.click('#forgetBtn'); await p.click('#forgetYes'); await p.waitForTimeout(500);
    ok('L parcels kept after forget', await p.evaluate(() => loadParcels().length === 1));
    await p.context().close(); }
  // M. Parcel or documents: a message about documents starts as documents, the
  // switch changes the contents line and the price, and the label carries the type.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888100031 Пловдив офис Център, пращам документи'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(800);
    ok('M documents detected', await p.evaluate(() => $('pType').value === 'document' && $('pDesc').value === 'Документи'), await p.evaluate(() => $('pType').value + '|' + $('pDesc').value));
    ok('M preview sent as document', ((await state()).lastLabel || {}).label && (await state()).lastLabel.label.shipmentType === 'document');
    await p.click('#pTypeSeg button[data-val="pack"]'); await p.waitForTimeout(900);
    ok('M back to parcel restores contents', await p.evaluate(() => $('pType').value === 'pack' && $('pDesc').value !== 'Документи'), await p.evaluate(() => $('pDesc').value));
    ok('M preview re-quoted as parcel', (await state()).lastLabel.label.shipmentType === 'pack');
    await parse(p, 'Георги Иванов 0899100032 Варна офис Чайка'); await p.waitForTimeout(800);
    ok('M plain message starts as parcel', await p.evaluate(() => $('pType').value === 'pack'));
    await p.click('#pTypeSeg button[data-val="document"]'); await p.waitForTimeout(900);
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)', { timeout: 15000 });
    ok('M created as document', (await state()).lastLabel.label.shipmentType === 'document' && (await state()).lastLabel.label.shipmentDescription === 'Документи');
    ok('M product for documents is a parcel', await p.evaluate(() => [docHint('Искам калъф за документи'), docHint('не са документи, а дрехи'), docHint('документ за гаранция')].every((x) => x === false)));
    ok('M batch rows carry their own type', await p.evaluate(() => { BATCH = [{ name: 'А', phone: '0888000000', cod: '', cur: 'EUR', type: 'document', officeCode: '1', ed: null }]; const o = batchOverrides(BATCH[0]); BATCH = []; return o.shipmentType === 'document' && o.description === 'Документи'; }));
    ok('M no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }
  // N. Offices and names: an unsure office is not preselected; brackets and capitals
  // do not hide the name; a waybill can be cancelled in Econt from the Parcels tab.
  { const p = await fresh(b, { cod: false });
    await parse(p, 'Мария Петрова 0888100041 Еконт София'); await p.waitForSelector('#preview:not(.hide)'); await p.waitForTimeout(600);
    ok('N unsure office not preselected', await p.evaluate(() => $('pOffice').value === '' && $('pOffice').options.length > 2), await p.evaluate(() => $('officeHint').textContent));
    await p.click('#createBtn'); await p.waitForTimeout(400);
    ok('N no create without an office', (await state()).createdLabels.filter((l) => l.phone === '0888100041').length === 0);
    await parse(p, 'Борислав Манолов (GreenBag), 0888100043, Еконт Варна Чайка, НП 100 лв, преглед'); await p.waitForTimeout(800);
    ok('N bracket note not in the name', await p.evaluate(() => $('pName').value === 'Борислав Манолов'), await p.evaluate(() => $('pName').value));
    ok('N sure office preselected', await p.evaluate(() => $('pOffice').value !== ''));
    // The seller's own note under the order holds a country, a street name in many towns.
    const office = () => p.evaluate(() => ({ code: $('pOffice').value, n: $('pOffice').options.length, first: $('pOffice').options[0].textContent, hint: $('officeHint').textContent }));
    await parse(p, 'Иван Петров, 0888100044, Еконт Варна Чайка, НП 110 €, преглед\n119 купени в България, Частно Лице'); await p.waitForTimeout(800);
    let of = await office();
    ok('N note under the order does not change the office', of.code === '3333' && /сигурно/.test(of.hint), JSON.stringify(of));
    await parse(p, 'Иван Петров, 0888100045, Еконт Варна, НП 110 €, преглед\n119 купени в България, Частно Лице'); await p.waitForTimeout(800);
    of = await office();
    ok('N only the town: every office there, none picked', of.code === '' && of.n === 6 && of.first === 'Избери офис' && /само градът/.test(of.hint), JSON.stringify(of));
    await parse(p, 'Иван Петров, 0888100046, Еконт, НП 110 €, преглед'); await p.waitForTimeout(800);
    of = await office();
    ok('N no office written: said so', of.code === '' && of.n === 1 && /не пише офис/.test(of.first), JSON.stringify(of));
    // Several results in the search box are not settled by taking the first.
    await p.fill('#officeSearch', 'Варна'); await p.click('#officeSearchBtn'); await p.waitForTimeout(700);
    of = await office();
    ok('N search with several results asks', of.code === '' && of.n === 6 && of.first === 'Избери офис', JSON.stringify(of));
    await p.fill('#officeSearch', 'варна чайка'); await p.click('#officeSearchBtn'); await p.waitForTimeout(700);
    of = await office();
    ok('N search that names one office takes it', of.code === '3333', JSON.stringify(of));
    // The same in a paste of several.
    await parse(p, 'Иван Петров, 0888100047, Еконт Варна Чайка, НП 110 €\n119 купени в България, pp.285\n\nМария Иванова, 0888100048, Еконт Варна, НП 50 €\n119 купени в България'); await p.waitForSelector('#batch:not(.hide)'); await p.waitForTimeout(500);
    const rows = await p.evaluate(() => BATCH.map((r) => [r.officeCode || '', r.on, batchRowStatus(r).text].join('|')));
    ok('N paste of two: one ready, one waits for its office', rows.length === 2 && rows[0].startsWith('3333|true|') && rows[1] === '|false|написан е само градът, избери офис', rows.join(' / '));
    await p.click('#batchCancelBtn').catch(() => {}); await p.waitForTimeout(300);
    await parse(p, 'МАРИЯ ИВАНОВА 0888100042 Еконт Варна Чайка'); await p.waitForTimeout(800);
    ok('N capitals name read', await p.evaluate(() => $('pName').value === 'Мария Иванова'), await p.evaluate(() => $('pName').value));
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)', { timeout: 15000 });
    const num = (await state()).createdLabels.slice(-1)[0].number;
    await p.evaluate(() => addParcel({ number: '1999999999991', createdAt: Date.now(), mode: CONFIG.mode }));
    await p.evaluate(() => switchTab('parcels')); await p.waitForTimeout(800);
    await p.click(`.parcel[data-num="${num}"] [data-toggle]`);
    await p.click(`.parcel[data-num="${num}"] [data-cancel]`);
    await p.click(`.parcel[data-num="${num}"] [data-cyes]`); await p.waitForTimeout(1200);
    ok('N cancelled in Econt', (await state()).createdLabels.find((l) => String(l.number) === String(num)).deleted === true);
    ok('N cancelled parcel off the list', await p.evaluate((n) => !loadParcels().some((x) => x.number === n), String(num)));
    await p.click('.parcel[data-num="1999999999991"] [data-toggle]');
    await p.click('.parcel[data-num="1999999999991"] [data-cancel]');
    await p.click('.parcel[data-num="1999999999991"] [data-cyes]'); await p.waitForTimeout(1200);
    ok('N refused cancel keeps the parcel', await p.evaluate(() => loadParcels().some((x) => x.number === '1999999999991')));
    ok('N refused cancel shows Econt words', /приета/.test(await p.textContent('.parcel[data-num="1999999999991"] [data-cmsg]')));
    ok('N no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }
  // O. The report: Econt's waybills and payouts per month, every payout matched to its
  // parcel, one call at a time, months kept and not asked for again.
  { await mock.reset();
    const y = new Date().getFullYear(), L = y - 1, at = (yy, m, d) => Date.UTC(yy, m - 1, d, 10);
    const row = (n, t, cod, more) => Object.assign({ shipmentNumber: String(n), senderName: 'Магазин', createdDate: t, acceptedDate: t, status: 'Доставена', cdAmount: cod, cdCurrency: '€', courierServiceAmount: 5, courierServiceCurrency: '€', courierServiceMasterPayer: 'receiver', receiverPhone: '0888100001' }, more || {});
    const h = [];
    // This January: 3 pages, one cancelled, one returned, one in leva, one sent to the seller.
    for (let i = 0; i < 7; i++) h.push(row(1900000000000 + i, at(y, 1, 3 + i), 10, { status: i === 6 ? 'Върната на подателя' : 'Доставена', courierServiceMasterPayer: i < 2 ? 'sender' : 'receiver' }));
    h.push(row(1900000000099, at(y, 1, 20), 500, { status: 'Анулирана' }), row(1900000000100, at(y, 1, 21), 19.5583, { cdCurrency: 'BGN' }), row(1900000000101, at(y, 1, 22), 300, { receiverPhone: '+359 878 916 695' }));
    // Last year: an August with a big parcel Econt does not list, a March it lists nothing for.
    h.push(row(1800000000001, at(L, 8, 2), 100), row(1800000000002, at(L, 8, 3), 40, { status: 'Върната на подателя' }), row(1800000000003, at(L, 7, 9), 33));
    const payments = [{ num: 1900000000000, at: at(y, 1, 15), amount: 60, currency: '€' }, { num: 1900000000100, at: at(y, 1, 28), amount: 9.77915, currency: 'BGN' },
      { num: 1800000000001, at: at(L, 8, 12), amount: 100 }, { num: 1800000000900, at: at(L, 8, 25), amount: 5063 }, { num: 1800000000003, at: at(L, 8, 1), amount: 33 },
      { num: 1800000000301, at: at(L, 3, 10), amount: 20 }, { num: 1800000000302, at: at(L, 3, 20), amount: 30 }, { num: 555, at: at(L, 5, 5), amount: 7, type: 'MONEY_TRANSFER' }];
    const st0 = (m, d, cod) => ({ createdTime: at(L, m, d), cdCollectedAmount: cod, cdCollectedCurrency: 'EUR' });
    await mock.control({ history: h, payments, statuses: { 1800000000900: st0(8, 14, 5063), 1800000000301: st0(3, 2, 20), 1800000000302: st0(2, 27, 30) } });
    const p = await fresh(b, { cod: false, init: () => { localStorage.setItem('econt_report_v2', '{"production":{}}'); } });
    const ready = () => p.waitForFunction(() => /^Данните|^The figures/.test($('repStatus').textContent) && !REP_BUSY, null, { timeout: 60000 });
    const cells = (m) => p.evaluate((m) => { const tr = [...$('repTable').querySelectorAll('tbody tr')].find((x) => x.querySelector('.mlong').textContent === m); return tr ? [...tr.querySelectorAll('td')].map((x) => x.textContent.replace(/\u00A0/g, ' ')).join('|') : ''; }, m);
    const counts = async () => { const x = await state(); return [x.awbCalls, x.payCalls, x.tracks].join(); };
    // Paced: at the real pace, at most 3 calls in the first 2.5 seconds.
    await p.evaluate(() => switchTab('report')); await p.waitForTimeout(2500);
    const c0 = await state();
    ok('O one call at a time, paced', c0.awbCalls + c0.payCalls <= 3 && c0.awbCalls >= 1, JSON.stringify([c0.awbCalls, c0.payCalls]));
    ok('O only what the seller sent is asked for', c0.lastAwb && c0.lastAwb.side === 'sender', JSON.stringify(c0.lastAwb));
    // The arrows work while it loads: the worker goes on with the year on screen.
    await p.evaluate(() => { REP_GAP_MS = 5; }); await p.click('#repPrev');
    ok('O another year while loading', (await p.textContent('#repTitle')) === 'Отчет за ' + L && await p.evaluate(() => $('repTable').querySelectorAll('tbody tr').length === 12), await p.textContent('#repTitle'));
    await ready();
    ok('O August: the parcel missing from the list is found and counted', (await cells('Август')) === '3|5163 €|5196 €|1', await cells('Август'));
    ok('O July: counted when made, paid out later', (await cells('Юли')) === '1|33 €|0 €|0', await cells('Юли'));
    ok('O March: no list from Econt, its paid parcel counted, "at least"', (await cells('Март')) === '1+|20 €|50 €|0', await cells('Март'));
    ok('O February: a parcel of it was paid in March', (await cells('Февруари')) === '1+|30 €|0 €|0', await cells('Февруари'));
    ok('O May: only a money transfer', (await cells('Май')) === '0|0 €|7 €|0', await cells('Май'));
    ok('O the year: totals and what was added', /^Общо \d{4}Общо6\+5246 €5253 €1$/.test((await p.textContent('#repTable tfoot')).replace(/\u00A0/g, ' ').trim()) && /3 изплатени пратки липсват/.test(await p.textContent('#repStatus')), await p.textContent('#repTable tfoot') + ' ' + await p.textContent('#repStatus'));
    ok('O delivery column only when the seller paid some', await p.evaluate(() => !/Доставка/.test($('repTable').textContent + $('repNote').textContent) && /Знакът \+/.test($('repNote').textContent)));
    await p.click('#repNext'); await ready();
    ok('O January: 3 pages, cancelled and incoming left out, leva in euro', (await cells('Януари')) === '8|120 €|65 €|10 €|1', await cells('Януари'));
    ok('O delivery shown where it was paid', await p.evaluate(() => /Доставка/.test($('repTable').textContent) && /платена от теб/.test($('repNote').textContent)));
    const c1 = await counts();
    await p.evaluate(() => switchTab('new')); await p.evaluate(() => switchTab('report')); await p.waitForTimeout(400); await p.click('#repPrev'); await p.waitForTimeout(400);
    ok('O nothing is asked again', (await counts()) === c1 && /^Данните/.test(await p.textContent('#repStatus')), c1 + ' -> ' + await counts());
    ok('O the old saved report is gone', await p.evaluate(() => localStorage.getItem('econt_report_v2') === null && !!localStorage.getItem('econt_report_v3')));
    // The button asks for the whole year again; Econt refuses twice in the middle.
    await mock.control({ faults: { awb: { mode: 'limit', n: 2, after: 1 } } });
    await p.click('#repRefresh'); await p.waitForFunction(() => /пауза/.test($('repStatus').textContent), null, { timeout: 5000 }).catch(() => {});
    const paused = await p.textContent('#repStatus'); await ready();
    const c2 = await state();
    ok('O refused: says it waits, then goes on by itself', /Еконт поиска пауза/.test(paused) && c2.refused.awb === 2 && c2.payCalls === Number(c1.split(',')[1]) + 12 && (await cells('Август')) === '3|5163 €|5196 €|1', paused + ' ' + JSON.stringify(c2.refused) + ' ' + await cells('Август'));
    // Refused for good: says when it goes on, and what is there stays.
    await p.evaluate(() => { LIMIT_WAITS.splice(0, 4, 1, 1, 1, 1); });
    await mock.control({ faults: { awb: { mode: 'limit', n: 99 } } });
    await p.click('#repRefresh'); await p.waitForFunction(() => /ще продължа сам/.test($('repStatus').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('O refused for good: goes on later', /ще продължа сам след 10 минути/.test(await p.textContent('#repStatus')) && (await cells('Август')) === '3|5163 €|5196 €|1' && await p.evaluate(() => REP_TIMER > 0 && !REP_BUSY), await p.textContent('#repStatus'));
    await mock.control({ clearFaults: true });
    // Leaving the tab stops it, coming back finishes it.
    await p.evaluate(() => { REP_GAP_MS = 150; openReport(); }); await p.waitForTimeout(500); await p.evaluate(() => switchTab('new')); await p.waitForTimeout(400);
    const c3 = await counts(); await p.waitForTimeout(700);
    ok('O leaving the tab stops asking', (await counts()) === c3 && await p.evaluate(() => !REP_BUSY), c3 + ' -> ' + await counts());
    await p.evaluate(() => { REP_GAP_MS = 5; switchTab('report'); }); await ready();
    ok('O coming back finishes the year', (await cells('Януари')) === '0|0 €|0 €|0' && await p.evaluate(() => REP_FORCE.size === 0), await cells('Януари'));
    // Econt does not take the "sent by me" filter: asked without it, same numbers.
    await mock.control({ noSide: true });
    await p.click('#repNext'); await p.evaluate(() => { REP_FORCE = new Set(repMonths(REP_YEAR)); return openReport(); }); await ready();
    ok('O without the filter: the same numbers', (await cells('Януари')) === '8|120 €|65 €|10 €|1' && !('side' in (await state()).lastAwb), await cells('Януари'));
    await p.click('#langEn'); await p.waitForTimeout(200);
    ok('O English', /^Report for/.test(await p.textContent('#repTitle')) && /Turnover/.test(await p.textContent('#repTable')) && /^Turnover is/.test(await p.textContent('#repNote')));
    await p.click('#langBg');
    await p.setViewportSize({ width: 390, height: 800 }); await p.click('#repPrev'); await p.waitForTimeout(300);
    ok('O no scroll sideways on a phone', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && $('repTable').scrollWidth <= $('repTable').parentElement.clientWidth), await p.evaluate(() => [document.documentElement.scrollWidth, $('repTable').scrollWidth, $('repTable').parentElement.clientWidth].join()));
    ok('O no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }
  // P. "Too many requests": Econt refuses, the app waits and goes on by itself, and no
  // waybill is ever made twice or called unclear.
  { const p = await fresh(b, { cod: false });
    const limit = (op, n, after) => mock.control({ faults: { [op]: { mode: 'limit', n, after } } });
    const made = async (ph) => (await state()).createdLabels.filter((l) => l.phone === ph).length;
    const refused = async (op) => (await state()).refused[op] || 0;
    await limit('calculate', 1, 1);
    await parse(p, 'Иван Петров, 0888100061, Еконт Варна Чайка, НП 20 €'); await p.waitForSelector('#preview:not(.hide)');
    await p.waitForFunction(() => /пауза/.test($('priceBox').textContent), null, { timeout: 4000 }).catch(() => {});
    ok('P price says it waits', /Еконт поиска пауза/.test(await p.textContent('#priceBox')), await p.textContent('#priceBox'));
    await p.waitForFunction(() => /6,40/.test($('priceBox').textContent), null, { timeout: 8000 }).catch(() => {});
    ok('P price arrives after the pause', /6,40/.test(await p.textContent('#priceBox')) && (await refused('calculate')) === 1, await p.textContent('#priceBox'));

    await limit('create', 2, 1);
    await p.click('#createBtn');
    await p.waitForFunction(() => /Пауза от Еконт/.test($('createBtn').textContent), null, { timeout: 4000 }).catch(() => {});
    ok('P create says it waits, editor frozen', /Пауза от Еконт, още \d сек/.test(await p.textContent('#createBtn')) && await p.evaluate(() => $('preview').inert && createBusy()), await p.textContent('#createBtn'));
    await p.waitForSelector('#result:not(.hide)', { timeout: 15000 });
    ok('P create refused twice, then one waybill', (await made('0888100061')) === 1 && (await refused('create')) === 2 && await p.evaluate(() => loadParcels().length === 1 && loadUnsure().length === 0), JSON.stringify((await state()).refused));

    // Refused for good: said plainly, nothing made, nothing marked unclear, can be tried again.
    await p.evaluate(() => { LIMIT_WAITS.splice(0, 4, 1, 1, 1, 1); });
    await limit('create', 99);
    await parse(p, 'Иван Петров, 0888100062, Еконт Варна Чайка, НП 20 €'); await p.waitForFunction(() => /6,40/.test($('priceBox').textContent), null, { timeout: 8000 });
    const r0 = await refused('create');
    await p.click('#createBtn');
    await p.waitForFunction(() => /не е създадена/.test($('previewErr').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('P refused for good: says nothing was made', /Опитай пак след 10 минути\. Товарителницата не е създадена\./.test(await p.textContent('#previewErr')) && (await made('0888100062')) === 0 && (await refused('create')) - r0 === 5, await p.textContent('#previewErr'));
    ok('P ... not marked unclear, button works again', await p.evaluate(() => loadUnsure().length === 0 && $('dupWarn').classList.contains('hide') && !createBusy()));
    await mock.control({ clearFaults: true });
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)', { timeout: 15000 });
    ok('P ... then created once', (await made('0888100062')) === 1);

    // Econt says how long, and it is too long to wait: no waiting at all.
    await limit('create', 1, 1800);
    await parse(p, 'Иван Петров, 0888100063, Еконт Варна Чайка, НП 20 €'); await p.waitForFunction(() => /6,40/.test($('priceBox').textContent), null, { timeout: 8000 });
    await p.click('#createBtn'); await p.waitForFunction(() => $('previewErr').textContent, null, { timeout: 5000 }).catch(() => {});
    ok('P a half-hour refusal is said at once', /след 30 минути/.test(await p.textContent('#previewErr')) && (await made('0888100063')) === 0, await p.textContent('#previewErr'));

    // A list: one refusal in the middle is waited out.
    const list = (from, n) => Array.from({ length: n }, (_, i) => 'Иван Петров, 08881000' + (from + i) + ', Еконт Варна Чайка, НП 20 €').join('\n\n');
    await mock.control({ clearFaults: true });
    await parse(p, list(64, 3)); await p.waitForSelector('#batch:not(.hide)');
    await mock.control({ faults: { create: { mode: 'limit', n: 2, after: 1 } } });
    await p.click('#batchCreateBtn'); await idle(p, 30000);
    const n3 = [await made('0888100064'), await made('0888100065'), await made('0888100066')];
    ok('P list waits and makes one each', n3.join() === '1,1,1' && /Създадени са 3 товарителници/.test(await p.textContent('#batchInfo')) && await p.evaluate(() => loadUnsure().length === 0), n3.join() + ' ' + await p.textContent('#batchInfo'));

    // Econt keeps refusing after the first: the run stops, the rest stay ticked and go later.
    await p.click('#batchNewBtn');
    await parse(p, list(70, 4)); await p.waitForSelector('#batch:not(.hide)');
    await p.evaluate(() => { const _f = window.fetch; let k = 0; window._f = _f; window.fetch = (u, o) => (String(u).includes('/api/create') && ++k > 1 ? Promise.resolve(new Response(JSON.stringify({ ok: false, code: 'rate_limited', error: 'x' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : _f(u, o)); });
    await p.click('#batchCreateBtn'); await idle(p, 40000);
    const st = await p.evaluate(() => ({ info: $('batchInfo').textContent, err: $('batchErr').textContent, on: BATCH.map((r) => [r.on, !!r.done, !!r.unsure].join('')).join('|'), rows: [...document.querySelectorAll('.brow')].map((x) => x.textContent).join('|'), bar: $('batchBar').style.width }));
    ok('P list stops when Econt keeps refusing', /Спрях по средата\. Създадена е 1 товарителница\./.test(st.info) && /Останалите 3 пратки не са създадени/.test(st.err) && st.on === 'truetruefalse|truefalsefalse|truefalsefalse|truefalsefalse', JSON.stringify(st).slice(0, 420));
    ok('P ... rows read as before the run, not failed', !/x|Пауза/.test(st.rows.replace(/[^а-яА-Яx|]/g, '')) && st.bar === '25%', st.bar + ' ' + st.rows.slice(0, 200));
    await p.evaluate(() => { window.fetch = window._f; });
    await p.click('#batchCreateBtn'); await idle(p, 30000);
    const n4 = []; for (let i = 0; i < 4; i++) n4.push(await made('08881000' + (70 + i)));
    ok('P ... the next run makes the rest, one each', n4.join() === '1,1,1,1' && await p.evaluate(() => $('batchErr').textContent === '' && loadUnsure().length === 0), n4.join() + ' ' + await p.textContent('#batchInfo'));

    // The host of the app itself refuses with its own 429 page.
    await p.evaluate(() => { const _f = window.fetch; let k = 0; window.fetch = (u, o) => (String(u).includes('/api/create') && ++k === 1 ? Promise.resolve(new Response('<h1>Too Many Requests</h1>', { status: 429, headers: { 'Retry-After': '1' } })) : _f(u, o)); });
    await p.click('#batchNewBtn'); await parse(p, 'Иван Петров, 0888100080, Еконт Варна Чайка, НП 20 €'); await p.waitForSelector('#preview:not(.hide)');
    await p.click('#createBtn'); await p.waitForSelector('#result:not(.hide)', { timeout: 15000 });
    ok('P a 429 page from the host: waited out too', (await made('0888100080')) === 1 && await p.evaluate(() => loadUnsure().length === 0));
    ok('P no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }

  // Q. The Parcels tab asks Econt only about parcels still under way.
  { await mock.reset();
    const p = await fresh(b, { cod: false });
    const day = 86400000, done = { status: 'Доставена', sendTime: Date.now() - 5 * day, deliveryTime: Date.now() - 4 * day, cdCollected: 20, cdCurrency: 'EUR' };
    await p.evaluate(([done, day]) => {
      const mk = (i, x) => Object.assign({ number: String(1051602810000 + i), recipient: 'Клиент ' + i, cod: 20, currency: 'EUR', createdAt: Date.now() - 6 * day, mode: 'production', snapAt: Date.now() - day }, x);
      saveParcels([mk(1, { snap: { status: 'В движение', sendTime: Date.now() - day } }), mk(2, { snap: done }), mk(3, { snap: Object.assign({}, done, { cdCollected: 0 }) }), mk(4, { snap: { status: 'Анулирана' } }),
        mk(5, { snap: { status: 'Върната на подателя', deliveryTime: Date.now() - 20 * day }, createdAt: Date.now() - 30 * day }), mk(6, { snap: null, snapAt: 0 })]);
    }, [done, day]);
    const asked = async () => (await state()).tracks;
    await p.click('#navParcels'); await p.waitForFunction(() => !$('refreshParcelsBtn').hasAttribute('aria-busy') && /току-що/.test($('parcelsUpdated').textContent), null, { timeout: 8000 }).catch(() => {});
    ok('Q asked: under way, money not collected yet, never seen', (await asked()) === 1 && (await state()).lastTrack.join() === '1051602810001,1051602810003,1051602810006', JSON.stringify((await state()).lastTrack));
    ok('Q the finished ones show their saved status', await p.evaluate(() => /Доставена/.test(document.querySelector('.parcel[data-num="1051602810002"]').textContent) && !document.querySelector('.pstat.sk')));
    await p.click('#navNew'); await p.click('#navParcels'); await p.waitForTimeout(500);
    ok('Q opened again within two minutes: nothing asked', (await asked()) === 1, String(await asked()));
    ok('Q ... and the details are still there', await p.evaluate(() => /Проследяване/.test(document.querySelector('.parcel[data-num="1051602810001"] [data-details]').textContent)));
    await p.click('.parcel[data-num="1051602810002"] [data-toggle]'); await p.waitForFunction(() => /Проследяване/.test(document.querySelector('.parcel[data-num="1051602810002"] [data-details]').textContent), null, { timeout: 5000 }).catch(() => {});
    ok('Q a finished parcel opened: its history is fetched, once', (await asked()) === 2 && (await state()).lastTrack.join() === '1051602810002' && await p.evaluate(() => /Проследяване/.test(document.querySelector('.parcel[data-num="1051602810002"] [data-details]').textContent)), JSON.stringify((await state()).lastTrack));
    await p.click('.parcel[data-num="1051602810002"] [data-toggle]'); await p.click('.parcel[data-num="1051602810002"] [data-toggle]'); await p.waitForTimeout(300);
    ok('Q ... opened again: not asked again', (await asked()) === 2);
    // Refused while refreshing: says so, goes on, keeps what came before.
    await p.evaluate(() => saveParcels(Array.from({ length: 25 }, (_, i) => ({ number: String(1051602820000 + i), recipient: 'К ' + i, createdAt: Date.now(), mode: 'production' }))));
    await mock.control({ faults: { track: { mode: 'limit', n: 1, after: 2 } } });
    await p.click('#navNew'); await p.click('#navParcels');
    await p.waitForFunction(() => /пауза/.test($('parcelsUpdated').textContent), null, { timeout: 4000 }).catch(() => {});
    const line = await p.textContent('#parcelsUpdated');
    await p.waitForFunction(() => loadParcels().every((x) => x.snapAt), null, { timeout: 15000 }).catch(() => {});
    ok('Q refused: waits and gets all 25', /Еконт поиска пауза/.test(line) && await p.evaluate(() => loadParcels().every((x) => x.snapAt) && /току-що/.test($('parcelsUpdated').textContent)) && (await asked()) === 5, line + ' ' + (await asked()));
    // Leaving the tab stops the round.
    await p.evaluate(() => saveParcels(Array.from({ length: 60 }, (_, i) => ({ number: String(1051602830000 + i), recipient: 'К ' + i, createdAt: Date.now(), mode: 'production' }))));
    await mock.control({ faults: { track: { mode: 'slow', ms: 400, n: 99 } } });
    const a0 = await asked(); await p.click('#navNew'); await p.click('#navParcels'); await p.waitForTimeout(500); await p.click('#navNew'); await p.waitForTimeout(1600);
    ok('Q leaving the tab stops asking', (await asked()) - a0 <= 2, String((await asked()) - a0));
    await mock.control({ clearFaults: true });
    // Every parcel finished: the button says there is nothing to refresh.
    await p.evaluate(([done]) => saveParcels([{ number: '1051602810002', recipient: 'К', cod: 20, createdAt: Date.now() - 6 * 86400000, mode: 'production', snap: done, snapAt: Date.now() - 86400000 }]), [done]);
    const a1 = await asked(); await p.click('#navParcels'); await p.waitForTimeout(300); await p.click('#refreshParcelsBtn'); await p.waitForTimeout(200);
    ok('Q nothing left to refresh: said, not asked', /приключили/.test(await p.textContent('#toast')) && (await asked()) === a1, await p.textContent('#toast'));
    ok('Q no errors', p.errs.length === 0, p.errs.join('|')); await p.context().close(); }
  await b.close();
  finish();
})().catch((e) => finish(e));
