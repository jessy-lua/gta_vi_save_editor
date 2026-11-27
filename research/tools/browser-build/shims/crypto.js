const { continueHash } = require('../../../vendor/storysave/vendor/sha256-continuation.cjs');
function createHash(algorithm) {
  if (String(algorithm).toLowerCase() !== 'sha256') throw new Error('Only sha256 is available');
  let parts = [];
  return {
    update(data) { parts.push(Buffer.from(data)); return this; },
    digest(encoding) {
      const out = continueHash(Buffer.concat(parts));
      return encoding === 'hex' ? out.toString('hex') : out;
    }
  };
}
module.exports = { createHash };
