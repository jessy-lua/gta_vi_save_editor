import fs from 'node:fs';
const text = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
for (const n of [2696, 2726, 19958, 19988]) {
  const re = new RegExp('(?:\\:|\\,)\\s*' + n + '(?=[,}\\s])', 'g');
  let m;
  while ((m = re.exec(text))) {
    const head = text.slice(0, m.index);
    const keys = [...head.matchAll(/\$0x[0-9a-f]{8}/g)].map(x => x[0]);
    console.log(n, 'at', m.index, 'nearest keys', keys.slice(-5).join(' '), 'context', JSON.stringify(text.slice(m.index - 60, m.index + 30)));
  }
}
