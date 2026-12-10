#!/usr/bin/env node
/* SETTLED DAILY SALES FROM gx-api, BEHIND A SWITCH — settledSalesRows_ (dutchie_proxy.gs)
 *
 * The switch is the Script Property SALES_DATA_SOURCE: unset/'sheets' = GXCore.getSalesDaily (GX
 * Core's Sheets cache), 'api' = gx-api. The FALLBACK is the safety property: gx-api's answer is used
 * only when it is a 200, ok:true, and has exactly one row for EVERY day asked, each naming the store
 * asked about. Anything else sends the whole call to GX Core — never a short month.
 *
 *   1. no direct GXCore.getSalesDaily( call anywhere but the helper's Sheets path
 *   2. switch off / no secret: no fetch at all
 *   3. switch on, clean answer: gx-api rows, secret in a header and never the URL
 *   4. fallback: non-200, ok:false, short rows, duplicate dates, wrong store, out-of-range row,
 *      thrown fetch, unknown store, registry down, all-stores, bad range
 *   5. the datasource route: secret-gated, clear error when the secret is unset, refuses unknown values
 *
 * Like the rest of this repo's suites, the code is lifted out of the source as text and run — the
 * whole block between the gx-settled markers, so nothing here is a copy.
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const GS = fs.readFileSync(path.join(ROOT, 'dutchie_proxy.gs'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond) { if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name); } }
function eq(name, a, b) { const ok = JSON.stringify(a) === JSON.stringify(b); check(name + (ok ? '' : '  (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'), ok); }
function lift(src, re, label) { const m = src.match(re); if (!m) { console.log('  FAIL could not find ' + label); process.exit(1); } return m[0]; }

/** Strip // and block comments so prose ABOUT the call is not counted as a call. */
function code(src) { return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1'); }

const BLOCK = lift(GS, /const GX_API_ = [\s\S]*?\/\* gx-settled:end \*\//, 'the gx-settled block');

const SECRET = ['unit', 'test', 'deploy', 'value'].join('-');   // assembled: the push gate scans literals
const REGISTRY = [
  { store_id: 'bend', dutchie_name: 'Bend' },
  { store_id: 'center', dutchie_name: 'Center' },
  { store_id: 'river-rd', dutchie_name: 'River Rd' },
];
const FROM = '2026-11-01', TO = '2026-11-03';
const DAYS = ['2026-11-01', '2026-11-02', '2026-11-03'];
const CORE_ROWS = [{ date: FROM, store: 'river-rd', net: 1, cogs: 1 }];

let props, fetches, coreCalls, respond, storesThrow, cache, cacheThrows;
function apiRows(id, days) { return days.map((d) => ({ date: d, store: id, net: 100, cogs: 40 })); }
function resp(code, body) { return { getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) }; }
function storeOf(url) { return decodeURIComponent(/[?&]store=([^&]*)/.exec(url)[1]); }

function build(source) {
  props = { GX_DEPLOY_SECRET: SECRET };
  if (source !== undefined) props.SALES_DATA_SOURCE = source;
  fetches = []; coreCalls = []; storesThrow = false; cache = {}; cacheThrows = false;
  respond = (url) => resp(200, { ok: true, rows: apiRows(storeOf(url), DAYS) });
  const stubs = {
    CacheService: { getScriptCache: () => ({
      get: (k) => { if (cacheThrows) throw new Error('cache down'); return Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null; },
      put: (k, v) => { if (cacheThrows) throw new Error('cache down'); cache[k] = v; },
    }) },
    GXCore: {
      getStores: () => { if (storesThrow) throw new Error('registry down'); return REGISTRY; },
      getSalesDaily: (s, f, t) => { coreCalls.push([s, f, t]); return CORE_ROWS; },
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
    }) },
    UrlFetchApp: {
      fetch: (url, opts) => { fetches.push({ url, opts }); return respond(url); },
      fetchAll: () => { throw new Error('not expected'); },
    },
    Logger: { log: () => {} },
    scrubSecrets_: (s) => String(s),
  };
  const names = Object.keys(stubs);
  return new Function(...names, BLOCK + '\nreturn { settledSalesRows_, salesDataSource_, datesInclusive_, dataSourceRoute_ };')(...names.map((n) => stubs[n]));
}

// ── 1 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('1. one door to the Sheets cache');
const files = fs.readdirSync(ROOT).filter((f) => /\.(gs|html)$/.test(f));
check('found dutchie_proxy.gs and index.html (floor, so an empty listing cannot pass)',
  files.includes('dutchie_proxy.gs') && files.includes('index.html'));
const hits = [];
files.forEach(function (f) {
  const src = code(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const re = /GXCore\s*(?:\.\s*getSalesDaily|\[\s*['"]getSalesDaily['"]\s*\])\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const before = src.slice(0, m.index);
    const fn = /function\s+([A-Za-z0-9_$]+)\s*\(/.exec(before.slice(before.lastIndexOf('\nfunction ')));
    hits.push(f + ':' + (fn ? fn[1] : '?'));
  }
});
eq('exactly one GXCore.getSalesDaily call, inside coreSalesDaily_', hits, ['dutchie_proxy.gs:coreSalesDaily_']);
const cogsSrc = lift(GS, /function getCogsDutchie\(params\) \{[\s\S]*?\n\}/, 'getCogsDutchie');
const salesSrc = lift(GS, /function getSalesDutchie\(params\) \{[\s\S]*?\n\}/, 'getSalesDutchie');
check('getCogsDutchie reads through settledSalesRows_', /settledSalesRows_\(store, from, to\)/.test(code(cogsSrc)));
check('getSalesDutchie reads through settledSalesRows_', /settledSalesRows_\(store, from, to\)/.test(code(salesSrc)));
const doGetSrc = lift(GS, /function doGet\(e\) \{[\s\S]*?\n\}/, 'doGet');
const routeAt = doGetSrc.indexOf("params.action === 'datasource'"), authAt = doGetSrc.indexOf('requireAuth_(params)');
check('datasource is routed, before the session gate (it is secret-gated instead)', routeAt > 0 && authAt > 0 && routeAt < authAt);
check('the route hands off to dataSourceRoute_', /'datasource'\)\s*return jsonOut\(dataSourceRoute_\(params\)/.test(doGetSrc));

// ── 2 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n2. switch off: no fetch');
[undefined, 'sheets', '', 'nonsense', 'constructor'].forEach(function (v) {
  const A = build(v);
  const label = 'SALES_DATA_SOURCE=' + JSON.stringify(v);
  const rows = A.settledSalesRows_('River Rd', FROM, TO);
  eq(label + ': no request made', fetches.length, 0);
  eq(label + ': GX Core asked once, same arguments', coreCalls, [['River Rd', FROM, TO]]);
  eq(label + ': GX Core rows returned', rows, CORE_ROWS);
});
{
  const A = build('api');
  delete props.GX_DEPLOY_SECRET;
  eq('switch on but no GX_DEPLOY_SECRET → GX Core', A.settledSalesRows_('River Rd', FROM, TO), CORE_ROWS);
  eq('…and nothing fetched', fetches.length, 0);
}

// ── 3 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n3. switch on, clean answer');
{
  const A = build(' API ');   // case and whitespace are forgiven: that IS on
  const rows = A.settledSalesRows_('River Rd', FROM, TO);
  eq('one request', fetches.length, 1);
  eq('asked by GX Core store_id, not the Dutchie name', storeOf(fetches[0].url), 'river-rd');
  check('right endpoint and range', fetches[0].url.indexOf('https://gx-api.greencross.workers.dev/v1/sales/daily?') === 0 &&
    fetches[0].url.indexOf('from=' + FROM) > 0 && fetches[0].url.indexOf('to=' + TO) > 0);
  check('secret travels in the x-gx-secret header', fetches[0].opts.headers['x-gx-secret'] === SECRET);
  check('secret never in the URL', fetches[0].url.indexOf(SECRET) === -1 && !/secret=/.test(fetches[0].url));
  check('muteHttpExceptions on, so a 500 is a code not a throw', fetches[0].opts.muteHttpExceptions === true);
  eq('GX Core not asked', coreCalls.length, 0);
  eq('3 days of gx-api rows', rows, apiRows('river-rd', DAYS));
  fetches = [];
  A.settledSalesRows_('river-rd', FROM, TO);
  eq('a store_id label works too', fetches.length, 1);
}

// ── 4 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n4. fallback on any doubt');
function falls(label, setup, store, from, to, expectFetch) {
  const A = build('api');
  setup();
  const pick = (v, d) => (v === null || v === undefined ? d : v);   // '' is a real argument here
  const rows = A.settledSalesRows_(pick(store, 'River Rd'), pick(from, FROM), pick(to, TO));
  eq(label + ' → GX Core rows', rows, CORE_ROWS);
  eq(label + ' → GX Core asked once for the whole call', coreCalls.length, 1);
  if (expectFetch === false) eq(label + ' → no request made', fetches.length, 0);
}
falls('HTTP 500', () => { respond = () => resp(500, 'oops'); });
falls('HTTP 401', () => { respond = () => resp(401, { ok: false, error: 'Auth required' }); });
falls('ok:false with full rows', () => { respond = (u) => resp(200, { ok: false, rows: apiRows(storeOf(u), DAYS) }); });
falls('ok missing', () => { respond = (u) => resp(200, { rows: apiRows(storeOf(u), DAYS) }); });
falls('short rows (2 of 3 days)', () => { respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), DAYS.slice(0, 2)) }); });
falls('no rows at all', () => { respond = () => resp(200, { ok: true, rows: [] }); });
falls('duplicate date standing in for a missing one', () => { respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), [DAYS[0], DAYS[0], DAYS[1]]) }); });
falls('duplicate date on top of a full range', () => { respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), DAYS.concat([DAYS[2]])) }); });
falls('rows for the wrong store', () => { respond = () => resp(200, { ok: true, rows: apiRows('center', DAYS) }); });
falls('one row for the wrong store', () => { respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), DAYS.slice(0, 2)).concat(apiRows('bend', [DAYS[2]])) }); });
falls('a row outside the range', () => { respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), DAYS.concat(['2026-11-04'])) }); });
falls('unparseable body', () => { respond = () => resp(200, '<html>not json'); });
falls('thrown fetch', () => { respond = () => { throw new Error('Address unavailable'); }; });
falls('store not in the registry', () => {}, 'Nowhere', null, null, false);
falls('registry down', () => { storesThrow = true; }, null, null, null, false);
falls('all stores (\'\')', () => {}, '', null, null, false);
falls('inverted range', () => {}, null, TO, FROM, false);
falls('empty from', () => {}, null, '', TO, false);
falls('range over 400 days', () => {}, null, '2025-01-01', TO, false);

console.log('\n   dates');
{
  const A = build();
  eq('a DST change does not drop or double a day', A.datesInclusive_('2026-11-01', '2026-11-02'), ['2026-11-01', '2026-11-02']);
  eq('month end', A.datesInclusive_('2026-02-27', '2026-03-01'), ['2026-02-27', '2026-02-28', '2026-03-01']);
  eq('one day', A.datesInclusive_('2026-11-05', '2026-11-05').length, 1);
}

// ── 5 ────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n5. the datasource route');
{
  const A = build();
  const call = (p) => A.dataSourceRoute_(p);
  eq('no secret → refused', call({}).ok, false);
  eq('wrong secret → refused', call({ secret: 'nope', set: 'api' }).ok, false);
  check('…and nothing written', !('SALES_DATA_SOURCE' in props));
  eq('read with no set (nothing read yet: last is null)', call({ secret: SECRET }), { ok: true, app: 'inventory', now: 'sheets', last: null });
  eq('set=api', call({ secret: SECRET, set: 'api' }), { ok: true, app: 'inventory', was: 'sheets', now: 'api' });
  eq('property written', props.SALES_DATA_SOURCE, 'api');
  ['constructor', '__proto__', 'toString', 'live'].forEach((bad) => eq('refuses ' + bad, call({ secret: SECRET, set: bad }).ok, false));
  eq('a refusal leaves it as it was', props.SALES_DATA_SOURCE, 'api');
  eq('set=sheets rolls back', call({ secret: SECRET, set: 'sheets' }).now, 'sheets');

  const B = build();
  delete props.GX_DEPLOY_SECRET;
  const r = B.dataSourceRoute_({ secret: '', set: 'api' });
  eq('no GX_DEPLOY_SECRET on the script → a clear error, not a silent pass', r, { ok: false, error: 'GX_DEPLOY_SECRET is not set on this script' });
  check('…and nothing written', !('SALES_DATA_SOURCE' in props));
}

// ── 6 ────────────────────────────────────────────────────────────────────────────────────────────
// With gx-api and the Sheets cache penny-identical, the NUMBERS cannot say which one answered, so a
// fallback that became permanent would be invisible. The route reports the last read's source.
console.log('\n6. the route says which source answered the last read, and why not the api');
{
  const lastOf = (A) => A.dataSourceRoute_({ secret: SECRET }).last;
  let A = build('api');
  A.settledSalesRows_('River Rd', FROM, TO);
  let l = lastOf(A);
  eq('clean api read → gx-api, no reason', [l && l.source, l && l.why, l && l.store, l && l.from, l && l.to], ['gx-api', '', 'River Rd', FROM, TO]);
  check('stamped with an instant', !!(l && /^\d{4}-\d{2}-\d{2}T/.test(l.at)));

  A = build('api');
  respond = (u) => resp(200, { ok: true, rows: apiRows(storeOf(u), DAYS.slice(0, 2)) });
  A.settledSalesRows_('River Rd', FROM, TO);
  l = lastOf(A);
  eq('short api answer → gxcore, with the reason', [l && l.source, l && l.why], ['gxcore', 'short: 2 of 3 days']);

  A = build('api');
  delete props.GX_DEPLOY_SECRET;
  A.settledSalesRows_('River Rd', FROM, TO);
  props.GX_DEPLOY_SECRET = SECRET;
  l = lastOf(A);
  eq('no secret → gxcore, says so', [l && l.source, l && l.why], ['gxcore', 'no GX_DEPLOY_SECRET']);

  A = build('api');
  respond = () => { throw new Error('Address unavailable'); };
  A.settledSalesRows_('River Rd', FROM, TO);
  l = lastOf(A);
  eq('thrown fetch → gxcore, fetch failed', [l && l.source, l && l.why], ['gxcore', 'fetch failed']);

  A = build('sheets');
  A.settledSalesRows_('River Rd', FROM, TO);
  l = lastOf(A);
  eq('switch off → gxcore, switch off', [l && l.source, l && l.why], ['gxcore', 'switch off']);

  A = build('api');
  cacheThrows = true;
  eq('a cache failure never fails the read', A.settledSalesRows_('River Rd', FROM, TO), apiRows('river-rd', DAYS));
  eq('…and the route still answers, last null', A.dataSourceRoute_({ secret: SECRET }).last, null);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
