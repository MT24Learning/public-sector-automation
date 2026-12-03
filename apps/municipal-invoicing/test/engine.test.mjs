// Run with: npm test   (or: node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const Core = createRequire(import.meta.url)('../src/core.js');

test('kilograms become hundredths of a tonne, exactly when the weight is a multiple of 10 kg', () => {
  assert.deepEqual(Core.kgToCt(452930), { ct: 45293, exact: true });
  assert.deepEqual(Core.kgToCt(452935), { ct: 45294, exact: false }); // half-up
  assert.deepEqual(Core.kgToCt(452934), { ct: 45293, exact: false });
});

test('one commune-month: HT = quantity x unit price, VAT rounded half-up, TTC = HT + VAT', () => {
  // 452,93 t x 100,00 DH = 45 293,00 HT ; VAT 20 % = 9 058,60 ; TTC 54 351,60
  assert.deepEqual(Core.computeLine(45293, 10000, 20), { ht: 4529300, tva: 905860, ttc: 5435160 });
  // 1,01 t x 33,33 DH = 33,6633 -> 33,66 HT ; VAT 20 % = 6,732 -> 6,73
  assert.deepEqual(Core.computeLine(101, 3333, 20), { ht: 3366, tva: 673, ttc: 4039 });
});

test('integer rounding helper is half-up and symmetric', () => {
  assert.equal(Core.roundDiv(5, 10), 1);
  assert.equal(Core.roundDiv(14, 10), 1);
  assert.equal(Core.roundDiv(15, 10), 2);
  assert.equal(Core.roundDiv(-15, 10), -2);
});

test('amounts are parsed from French or English notation', () => {
  assert.equal(Core.parseAmount('100,00'), 10000);
  assert.equal(Core.parseAmount('1 234.5'), 123450);
  assert.equal(Core.parseAmount('100'), 10000);
});

test('the month is read from the recap title', () => {
  assert.deepEqual(Core.detectMonth('RÉCAPITULATIF MENSUEL DES TONNAGES — SEPTEMBRE 2026'), { m: 9, y: 2026 });
  assert.deepEqual(Core.detectMonth('Recap Decembre 2025'), { m: 12, y: 2025 });
  assert.equal(Core.detectMonth('no month here'), null);
});

test('amount in French words for the invoice', () => {
  assert.equal(Core.amountWordsFr(16638480), 'CENT SOIXANTE-SIX MILLE TROIS CENT QUATRE-VINGT-QUATRE DHS 80 CTS');
});
