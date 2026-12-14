// Tawny's bug (2026-12-14): searching "cream soda", the 1000MG line (SKU 45646781) was titled
// "Cream Soda Indica Magic Drops | 250mg" and carried Center's and Commercial's 250mg OOS rows.
// The OOS injector borrowed a SKU by loose name, and the loose key drops the dose, so the 250mg
// sales row took the 1000MG product's SKU and was grouped under it. Runs the REAL functions.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function extract(name) {
  const start = src.indexOf('function ' + name + '(');
  assert(start >= 0, 'missing function ' + name);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}
const lib = new Function(['inventoryDoseMg', 'normSkuForDose_'].map(extract).join('\n') +
  '\nreturn { normSkuForDose_ };')();

const cands = [{ name: 'Cream Soda Indica Magic Drops | 1000MG', sku: '45646781' }];
// 1. The reported case: a 250mg row never borrows the 1000MG SKU.
assert.strictEqual(lib.normSkuForDose_(cands, 'Cream Soda Indica Magic Drops | 250mg'), '');
// 2. Same dose (case differs) still borrows.
assert.strictEqual(lib.normSkuForDose_(cands, 'Cream Soda Indica Magic Drops | 1000mg'), '45646781');
// 3. No dose in the name: old behavior (borrow).
assert.strictEqual(lib.normSkuForDose_([{ name: 'Blue Dream', sku: 'A1' }], 'Blue Dream 10pk'), 'A1');
// 4. Two different SKUs fit: ambiguous, borrow none.
assert.strictEqual(lib.normSkuForDose_([{ name: 'X', sku: 'A' }, { name: 'X', sku: 'B' }], 'X'), '');
// 5. The injector uses the dose-aware helper.
assert(src.includes('normSkuForDose_(nameToSkuNorm[inventoryNormBrandKey(name, vel.brand)], name)'),
  'OOS injector must borrow SKUs through normSkuForDose_');
console.log('oos_sku_dose_test: ok');
