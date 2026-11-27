import fs from 'node:fs';
const b = fs.readFileSync('work/live_plain.bin');
const at = b.indexOf(Buffer.from('{"$0x', 'latin1'));
console.log('json at', at);
console.log(JSON.stringify(b.subarray(at, at + 1500).toString('latin1')));
const money = b.indexOf(Buffer.from('19958', 'latin1'));
console.log('19958 at', money, JSON.stringify(b.subarray(money - 160, money + 80).toString('latin1')));
