// Run with: npm test   (or: node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const Core = createRequire(import.meta.url)('../src/core.js');

const rules = { rate: 1792, hoursPerDay: 8, pct: 6, factor: 2, maxDays: 22 }; // 17,92 DH/hour, 2026
const run = (months) => Core.compute({ ...rules, months });

test('one full month: 22 days', () => {
  const r = run([{ y: 2026, m: 11, days: 22 }]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.tot, { days: 22, hours: 176, gross: 315392, emp: 18923, er: 37846, net: 296469 });
  assert.equal(r.vr1Total, 56769);
  assert.equal(r.from, '01/11/2026');
  assert.equal(r.to, '30/11/2026');
});

test('the employee share is truncated, never rounded up', () => {
  // 6 % of 3 153,92 = 189,2352 -> 189,23 ; 6 % of 286,72 = 17,2032 -> 17,20
  assert.equal(run([{ y: 2026, m: 11, days: 22 }]).rows[0].emp, 18923);
  assert.equal(run([{ y: 2026, m: 10, days: 2 }]).rows[0].emp, 1720);
  // 6 % of 15 x 8 x 17,92 = 129,024 -> 129,02
  assert.equal(run([{ y: 2026, m: 12, days: 15 }]).rows[0].emp, 12902);
});

test('several months cross-foot exactly (46 days = 2 + 22 + 22)', () => {
  const r = run([{ y: 2026, m: 12, days: 22 }, { y: 2026, m: 10, days: 2 }, { y: 2026, m: 11, days: 22 }]);
  assert.deepEqual(r.rows.map((x) => x.m), [10, 11, 12]); // sorted
  assert.deepEqual(r.tot, { days: 46, hours: 368, gross: 659456, emp: 39566, er: 79132, net: 619890 });
  assert.equal(r.tot.gross, r.tot.emp + r.tot.net);
  assert.equal(r.tot.er, r.tot.emp * 2);
  assert.equal(r.vr1Total, 118698);
  assert.deepEqual(r.quarters, ['2026-Q4']);
});

test('every row satisfies gross = net + employee share and employer = 2 x employee', () => {
  for (let days = 1; days <= 22; days++) {
    const x = run([{ y: 2026, m: 1, days }]).rows[0];
    assert.equal(x.gross, days * 8 * 1792);
    assert.equal(x.gross, x.net + x.emp);
    assert.equal(x.er, 2 * x.emp);
    assert.equal(x.emp, Math.floor((x.gross * 6) / 100));
  }
});

test('invalid input is reported, not computed', () => {
  assert.match(run([{ y: 2026, m: 11, days: 23 }]).errors[0], /22/);
  assert.equal(run([{ y: 2026, m: 11, days: 0 }]).errors.length, 1);
  assert.equal(run([{ y: 2026, m: 11, days: 5 }, { y: 2026, m: 11, days: 6 }]).errors.length, 1);
  assert.equal(Core.compute({ ...rules, rate: NaN, months: [{ y: 2027, m: 1, days: 5 }] }).errors.length, 1);
});

test('amounts in French words', () => {
  assert.equal(Core.amountWordsFr(619890), 'SIX MILLE CENT QUATRE-VINGT-DIX-HUIT DIRHAMS ET QUATRE-VINGT-DIX CENTIMES');
  assert.equal(Core.amountWordsFr(296469), 'DEUX MILLE NEUF CENT SOIXANTE-QUATRE DIRHAMS ET SOIXANTE-NEUF CENTIMES');
  assert.equal(Core.amountWordsFr(8000), 'QUATRE-VINGTS DIRHAMS');
  assert.equal(Core.amountWordsFr(100), 'UN DIRHAM');
});
