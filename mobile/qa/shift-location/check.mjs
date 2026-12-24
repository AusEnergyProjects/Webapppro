import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const read = name => readFileSync(join(process.argv[2], name));
const before = JSON.parse(read('pre-resume.json'));
const lockedOnly = process.argv[3] === '--locked';
assert.deepEqual(before, { first: true, background: true, stopped: false, confirmed: false, late: false, invalid: false },
  'Both the foreground point and the distinct new location must arrive before waking the phone.');
if (!lockedOnly) {
  const after = JSON.parse(read('final.json'));
  assert.deepEqual(after, { ...before, stopped: true, confirmed: true },
    'The device must send Stop, confirm the shift is closed and deliver no further locations.');
}

// A Home transition or an ignored lock command must not pass as a screen-off test.
for (const [file, locked] of [
  ['02-sharing.png', false], ['03-lock-before.png', true], ['04-lock-after.png', true],
  ...(lockedOnly ? [] : [['05-stopped.png', false]])
]) {
  const { data, width, height } = PNG.sync.read(read(file));
  assert.ok(width >= 1000 && height > width, file);
  let lit = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 18) lit++;
  assert.ok(locked ? lit === 0 : lit > width * height * 0.05, file + ' has the wrong display state.');
}
console.log(lockedOnly ? 'Confirmed a distinct simulated fix while locked, before resume.'
  : 'Confirmed simulated movement while locked, Stop and no later delivery.');
