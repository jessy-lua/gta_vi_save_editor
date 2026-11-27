function fail(ok, message) { if (!ok) throw new Error(message || 'Assertion failed'); }
function assert(value, message) { fail(value, message); }
assert.ok = (v, m) => fail(v, m);
assert.equal = (a, b, m) => fail(a == b, m || 'Values differ');
assert.strictEqual = (a, b, m) => fail(a === b, m || 'Values differ');
assert.notEqual = (a, b, m) => fail(a != b, m || 'Values equal');
assert.deepStrictEqual = (a, b, m) => fail(JSON.stringify(a) === JSON.stringify(b), m || 'Objects differ');
assert.throws = (fn, m) => { let threw = false; try { fn(); } catch { threw = true; } fail(threw, m || 'Expected throw'); };
module.exports = assert;
