// Runs page.js in Chrome against the native arm's outputs in <dir> (see
// native.sh) and requires byte equality plus the host properties it reports.
// Usage: node parity.mjs <dir>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch, page } from './cdp.mjs';

const dir = process.argv[2];
const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { server, origin } = await serve({ '/web/': join(repo, 'web'), '/native/': join(repo, 'native'), '/data/': dir });
const chrome = await launch();
let failed = false;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ' ' + detail : ''}`); if (!ok) failed = true; };
try {
  const p = await page(chrome.browser, `${origin}/web/test/blank.html`);
  const r = await p.evaluate(`import('/web/test/page.js').then((m) => m.run())`);
  console.log(`chrome ${chrome.version.product}`);
  const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
  for (const [key, file] of [['voicePkt', 'voice.pkt'], ['voiceDec', 'voice.dec'], ['musicPkt', 'music.pkt'],
    ['musicDec', 'music.dec'], ['dnnLeanDec', 'dnn_lean.dec']]) {
    const got = Buffer.from(r[key], 'base64'), want = readFileSync(join(dir, file));
    check(got.equals(want), `${file} browser == native`, `${got.length} B sha256 ${sha(got)} / ${sha(want)}`);
  }
  const mem = new Map(r.memory);
  const loanPhase = r.memory.filter(([l]) => !l.startsWith('steady'));
  console.log('memory', JSON.stringify(r.memory));
  check(mem.get('steady start') === mem.get('steady end'), 'linear memory constant over 2000 max-buffer decodes');
  check(loanPhase.every(([l, b], i) => !l.startsWith('last') || b === loanPhase[i - 1][1]), 'no growth between first and last call of each stream');
  check(r.refusals.decoder_complexity_lace === 'Unimplemented', 'lean refuses LACE decoder complexity', r.refusals.decoder_complexity_lace);
  check(r.refusals.dred_decoder === 'Unimplemented' && r.refusals.dred_alloc === 'Unimplemented', 'lean refuses DRED decoder and state');
  console.log('lean set_dred_duration:', r.refusals.encoder_dred_duration);
  check(r.released === 'foreign handle released', 'released handle refused', r.released);
  check(/does not match its pin/.test(r.pin), 'altered module refused by its pin');
  const d = r.discard;
  console.log('discard', JSON.stringify(d));
  check(d.counts.join() === '2,3' && d.stamped === 0xcd, 'normal return copies exclusive loans back');
  check(d.trap === 'contained trap: unreachable' && d.loan_after_trap.join() === '1,2,3', 'trap fails the call and copies nothing back');
  check(d.orphan === 'foreign instance discarded', 'handle of discarded instance orphaned');
  check(d.generation === 2 && d.fresh === 2, 'next call instantiates a fresh generation (make + bump from zero)');
  check(d.exit === 'contained trap: exit 7', 'proc_exit is the trap exit c');
  if (p.logs.length) console.log('page logs', p.logs);
} finally {
  await chrome.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
