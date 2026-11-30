#!/usr/bin/env node
/* ─── Same-name products split by size — tests ──────────────────────────────────────────────────
 *
 *   RUN:  node tests/same_name_size_split_test.js     (from the repo root; no deps, no network)
 *
 * Dutchie's productName is the ONLINE title, and the online menu gives the 1g and 2g of a product
 * one title on purpose. Inventory keyed rows by that name, so Tawny's 1g and 2g cloud bars showed
 * as one product (bug 2026-11-30), and the sales map let one size's sales OVERWRITE the other's.
 * This RUNS the helpers lifted out of dutchie_proxy.gs. If extraction fails it exits 2.
 *
 * Pinned:
 *   - two products sharing a name but not a size become "name | 1g" / "name | 2g"
 *   - a name with only one product, or a name that already states its size, is untouched
 *   - sales: each product keeps its own entry (by SKU); the plain name holds the SUM, flagged
 *     merged with no SKU; the same product listed twice is not double-counted
 *   - getInventory buckets by size and calls the split; the page skips merged entries by SKU
 */
'use strict';
const fs = require('fs');
const gs = fs.readFileSync(__dirname + '/../dutchie_proxy.gs', 'utf8');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

function lift(src, header) {
  const i = src.indexOf(header);
  if (i < 0) { console.error('EXTRACTION FAILED: ' + header + ' not found. Update the test, do not delete it.'); process.exit(2); }
  let depth = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) break;
  }
  return src.slice(i, j + 1);
}
const keysLine = (gs.match(/const VEL_MERGE_KEYS_ = \[[^\]]*\];/) || [])[0];
if (!keysLine) { console.error('EXTRACTION FAILED: VEL_MERGE_KEYS_'); process.exit(2); }
const code = [keysLine, lift(gs, 'function packageSizeLabel_('), lift(gs, 'function splitSameNameSizes_('),
  lift(gs, 'function addVelocityRow_(')].join('\n');
const { packageSizeLabel_, splitSameNameSizes_, addVelocityRow_ } =
  new Function(code + '\nreturn { packageSizeLabel_, splitSameNameSizes_, addVelocityRow_ };')();

let fails = 0;
function check(label, cond, detail) {
  if (cond) console.log('  ok   ' + label);
  else { fails++; console.log('  FAIL ' + label + (detail ? '\n       ' + detail : '')); }
}

// ── size label
check('2 g → "2g"', packageSizeLabel_({ unitWeight: 2, unitWeightUnit: 'g' }) === '2g');
check('0.5 → "0.5g", unit defaults to g', packageSizeLabel_({ unitWeight: 0.5 }) === '0.5g');
check('no weight → ""', packageSizeLabel_({ unitWeight: null }) === '' && packageSizeLabel_({}) === '');

// ── inventory split
const rows = [
  { name: 'Bomb Popz Cloud Bar', _size: '1g', sku: '11922335' },
  { name: 'Bomb Popz Cloud Bar', _size: '2g', sku: '07056077' },
  { name: 'Melon Sherbert Hybrid Cloud Bar | 1g', _size: '1g', sku: '29428380' },
  { name: 'Lighter', _size: '', sku: 'L1' },
];
splitSameNameSizes_(rows);
check('1g of a shared name gets " | 1g"', rows[0].name === 'Bomb Popz Cloud Bar | 1g', rows[0].name);
check('2g of a shared name gets " | 2g"', rows[1].name === 'Bomb Popz Cloud Bar | 2g', rows[1].name);
check('a name with one product is untouched', rows[2].name === 'Melon Sherbert Hybrid Cloud Bar | 1g');
check('a sizeless single product is untouched', rows[3].name === 'Lighter');

const already = [{ name: 'X Cart | 1g', _size: '1g' }, { name: 'X Cart | 1g', _size: '2g' }];
splitSameNameSizes_(already);
check('a name that already states the size is not doubled', already[0].name === 'X Cart | 1g', already[0].name);
check('...and the other size is still told apart', already[1].name === 'X Cart | 1g | 2g', already[1].name);

const noSize = [{ name: 'Y', _size: '' }, { name: 'Y', _size: '1g' }];
splitSameNameSizes_(noSize);
check('the sizeless one of a pair keeps the plain name', noSize[0].name === 'Y' && noSize[1].name === 'Y | 1g');

// ── sales map
const v = (sku, vel) => ({ sku, vel7: vel, vel14: vel, vel21: vel, vel28: vel, vel30: vel, vel90: vel,
  qty7: vel * 7, qty14: vel * 14, qty21: vel * 21, qty28: vel * 28, qty30: vel * 30, qty90: vel * 90, hasSalesHistory: true });
const b = {};
addVelocityRow_(b, 'Bomb Popz Cloud Bar', '1336082', v('11922335', 1));
addVelocityRow_(b, 'Bomb Popz Cloud Bar', '1336101', v('07056077', 2));
const plain = b['Bomb Popz Cloud Bar'];
check('plain name holds the SUM, not the last one', plain.vel14 === 3 && plain.qty28 === 84, JSON.stringify(plain));
check('plain SUM is flagged merged with no SKU', plain.merged === true && plain.sku === '');
const per = Object.keys(b).filter(k => k !== 'Bomb Popz Cloud Bar');
check('each product keeps its own entry', per.length === 2, per.join(', '));
const by = sku => Object.values(b).find(e => !e.merged && e.sku === sku);
check('1g entry has the 1g sales', by('11922335') && by('11922335').vel14 === 1);
check('2g entry has the 2g sales', by('07056077') && by('07056077').vel14 === 2);
addVelocityRow_(b, 'Bomb Popz Cloud Bar', '1336101', v('07056077', 2));
check('a product already in a merged name is not counted twice', b['Bomb Popz Cloud Bar'].vel14 === 3, String(b['Bomb Popz Cloud Bar'].vel14));
addVelocityRow_(b, 'Bomb Popz Cloud Bar', '1336200', v('55555555', 0.5));
check('a third size adds to the SUM and gets its own entry', b['Bomb Popz Cloud Bar'].vel14 === 3.5 && by('55555555'));

const single = {};
addVelocityRow_(single, 'Lighter', '9', v('L1', 4));
addVelocityRow_(single, 'Lighter', '9', v('L1', 4));
check('the same product listed twice is not double-counted', single.Lighter.vel14 === 4 && Object.keys(single).length === 1);
check('a single product is not flagged merged', !single.Lighter.merged && single.Lighter.sku === 'L1');

// ── wiring
const inv = lift(gs, 'function getInventory(');
check('getInventory buckets rows by name AND size', /const bucket = name \+ '\\u0000' \+ size/.test(inv));
check('getInventory calls splitSameNameSizes_', /splitSameNameSizes_\(Object\.values\(productMap\)\)/.test(inv));
check('getInventory strips _size from the payload', /const \{ _productId, _size, \.\.\.rest \} = p;/.test(inv));
check('getVelocityMap goes through addVelocityRow_', /addVelocityRow_\(velMap\[store\]/.test(lift(gs, 'function getVelocityMap(')));
check('the SKU backfill never gives a merged SUM a SKU', /!velMap\[store\]\[name\]\.merged && nameToSku\[name\]/.test(gs));
check('the page compares SKUs with leading zeros stripped (Sheets drops them: 07056077 → 7056077)',
  (lift(html, 'function velocityEntryForProduct(').match(/\.replace\(\/\^0\+\/, ''\)/g) || []).length >= 2);
check('the page skips merged entries in its SKU lookup', /if \(v && v\.merged\) return false;/.test(lift(html, 'function velocityEntryForProduct(')));

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
