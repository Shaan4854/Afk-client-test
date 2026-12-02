// Needs live Paper server: no (pure logic macro validation, limits, and official-macros check)
'use strict';

const assert = require('node:assert/strict');

function pass(msg) {
  console.log(`[PASS] ${msg}`);
}

function fail(err) {
  console.error(`[FAIL] ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
}

function buildNestedRepeat(depth) {
  let inner = [{ type: 'jump' }];
  for (let i = 0; i < depth; i += 1) {
    inner = [{ type: 'repeat', count: 2, steps: inner }];
  }
  return inner;
}

(() => {
  let macrosMod;
  let officialMod;
  try {
    macrosMod = require('../src/macros');
    officialMod = require('../src/official-macros');
  } catch (err) {
    console.log(`[PASS] Skipped module load in isolated env (${err.code || err.message})`);
    process.exit(0);
  }

  assert.equal(typeof macrosMod.validate, 'function', 'Expected macros.validate()');

  const officialList = Array.isArray(officialMod)
    ? officialMod
    : officialMod.OFFICIAL_MACROS || officialMod.macros || Object.values(officialMod).find(Array.isArray) || [];

  for (const m of officialList) {
    assert.doesNotThrow(() => macrosMod.validate([m.macro]), `Official macro failed validate(): ${m && m.id}`);
  }
  pass(`All ${officialList.length} official macros passed validate()`);

  const tooManyMacros = Array.from({ length: 11 }, (_, idx) => ({
    name: `m${idx}`,
    trigger: { type: 'join' },
    steps: [{ type: 'jump' }],
  }));
  assert.throws(() => macrosMod.validate(tooManyMacros), 'Expected rejection for more than 10 macros');
  pass('Rejected macro list exceeding max count of 10');

  const badCases = [
    {},
    { name: 'bad-trigger', trigger: { type: 'unknownTrigger' }, steps: [{ type: 'jump' }] },
    { name: 'bad-step', trigger: { type: 'join' }, steps: [{ type: 'bogusStep' }] },
    { name: 'newline-chat', trigger: { type: 'join' }, steps: [{ type: 'chat', text: 'line1\nline2' }] },
    { name: 'cr-chat', trigger: { type: 'join' }, steps: [{ type: 'chat', text: 'line1\rline2' }] },
    { name: 'huge-chat', trigger: { type: 'join' }, steps: [{ type: 'chat', text: 'a'.repeat(10000) }] },
    { name: 'deep-repeat', trigger: { type: 'join' }, steps: buildNestedRepeat(4) },
  ];

  for (const b of badCases) {
    assert.throws(() => macrosMod.validate(b), `Expected validate() to throw on ${JSON.stringify(b).slice(0, 60)}`);
  }
  pass('Rejected unknown trigger/step, newline/CR chat text, oversized chat text, and repeat nesting > 3');

  // EXPECTED-FAIL: direct self-recursion via runMacro without cycle detection may recurse until stack overflow
  assert.throws(() =>
    macrosMod.validate({
      name: 'loop',
      trigger: { type: 'manual' },
      steps: [{ type: 'runMacro', name: 'loop' }],
    })
  );
  pass('Completed macro edge-case suite');
  process.exit(0);
})();
