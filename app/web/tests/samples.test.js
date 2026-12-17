const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/percussion.js');
const {Bank} = require('../src/samples.js');

test('built-in drum playback does not wait for the optional sample database', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  let opens = 0;
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {open() { opens++; return {}; }},
  });
  try {
    const bank = new Bank();
    const result = await Promise.race([
      bank.prepare({}, 'マーチング・スネア', [38]),
      Promise.resolve().then(() => Promise.resolve()).then(() => 'pending'),
    ]);
    assert.equal(result, null);
    assert.equal(opens, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  }
});
