// Browser arm of the Opus checks; run by parity.mjs inside Chrome.
import { loadOpus, OpusError } from '/web/opus.js';
import { containedModule, ContainedFailure } from '/web/contained.js';
import { trapModule } from '/web/test/trapmod.js';

const get = async (p) => new Uint8Array(await (await fetch(p)).arrayBuffer());
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const concat = (parts) => { const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let a = 0; for (const p of parts) { o.set(p, a); a += p.length; } return o; };
const refusal = (f) => { try { f(); return 'accepted'; } catch (e) { return e instanceof OpusError ? e.kind : e instanceof ContainedFailure ? e.message : 'threw ' + e; } };

function packets(stream) {
  const v = new DataView(stream.buffer, stream.byteOffset), all = [];
  for (let at = 0; at < stream.length;) { const n = v.getUint32(at, true); all.push(stream.subarray(at + 4, at + 4 + n)); at += 4 + n; }
  return all;
}

export async function run() {
  const opus = await loadOpus('/web/../native/opus.wasm');
  const voice = await get('/data/voice.f32'), music = await get('/data/music.f32');
  const memory = [];
  const mark = (label) => memory.push([label, opus.host.memoryBytes()]);

  function encode(pcm, channels, isVoice) {
    const enc = opus.encoder(channels), frame = 960 * enc.channels * 4;
    mark(`created encoder ${channels}`);
    if (isVoice) { opus.setBitrate(enc, 32000); opus.setComplexity(enc, 8); opus.setFec(enc, false); opus.setDtx(enc, true); opus.setPacketLossPercent(enc, 20); }
    else { opus.setBitrate(enc, 96000); opus.setComplexity(enc, 10); }
    const out = new Uint8Array(1500), parts = [];
    for (let at = 0; at + frame <= pcm.length; at += frame) {
      const n = opus.encodeF32(enc, pcm.subarray(at, at + frame), out);
      const p = new Uint8Array(4 + n); new DataView(p.buffer).setUint32(0, n, true); p.set(out.subarray(0, n), 4); parts.push(p);
      if (at === 0) mark(`first encode ${channels}`);
    }
    mark(`last encode ${channels}`);
    opus.destroyEncoder(enc);
    return concat(parts);
  }

  // Same loss pattern as scripts/web_parity/main.hirsel decode_lean.
  function decode(stream, channels, plc, fec) {
    const dec = opus.decoder(channels), stride = dec.channels * 4;
    mark(`created decoder ${channels}`);
    const pcm = new Uint8Array(5760 * stride), frame = new Uint8Array(960 * stride), parts = [];
    const all = packets(stream);
    all.forEach((p, k) => {
      let n, src;
      if (plc && k % plc === 3) { n = opus.decodeF32(dec, null, frame); src = frame; }
      else if (fec && k % fec === 5 && k + 1 < all.length) { n = opus.decodeFecF32(dec, all[k + 1], frame); src = frame; }
      else { n = opus.decodeF32(dec, p, pcm); src = pcm; }
      parts.push(src.slice(0, n * stride));
      if (k === 0) mark(`first decode ${channels}`);
    });
    mark(`last decode ${channels}`);
    opus.destroyDecoder(dec);
    return concat(parts);
  }

  const voicePkt = encode(voice, 'Mono', true);
  const voiceDec = decode(voicePkt, 'Mono', 13, 11);
  const musicPkt = encode(music, 'Stereo', false);
  const musicDec = decode(musicPkt, 'Stereo', 17, 0);
  const dnnLeanDec = decode(await get('/data/dnn.pkt'), 'Mono', 0, 0);

  // Steady state: 2000 more stereo music decodes of maximum-size buffers.
  const steadyDec = opus.decoder('Stereo'), big = new Uint8Array(5760 * 8), mp = packets(musicPkt);
  mark('steady start');
  for (let i = 0; i < 2000; i++) opus.decodeF32(steadyDec, mp[i % mp.length], big);
  mark('steady end');

  const refusals = {
    decoder_complexity_lace: refusal(() => opus.setDecoderComplexity(steadyDec, 6)),
    dred_decoder: refusal(() => opus.dredDecoder()),
    dred_alloc: refusal(() => opus.dred()),
    encoder_dred_duration: refusal(() => { const e = opus.encoder('Mono'); try { opus.setDredDuration(e, 20); } finally { opus.destroyEncoder(e); } }),
  };
  opus.destroyDecoder(steadyDec);
  const released = refusal(() => opus.decoderReset(steadyDec));

  const wasm = await get('/web/../native/opus.wasm');
  wasm[wasm.length - 1] ^= 1;
  let pin;
  try { await loadOpus(wasm); pin = 'accepted'; } catch (e) { pin = e.message; }

  return { voicePkt: b64(voicePkt), voiceDec: b64(voiceDec), musicPkt: b64(musicPkt), musicDec: b64(musicDec),
    dnnLeanDec: b64(dnnLeanDec), memory, refusals, released, pin, discard: await discard() };
}

// FFI-13/14 on the host: a trap discards the instance, keeps exclusive loans,
// orphans its handles, and the next call instantiates a fresh generation.
async function discard() {
  const kind = 'local%2Ft@1/t/K';
  const admit = async (bytes) => {
    const pin = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
    return containedModule(bytes, { sha256: pin, prefix: 't_' });
  };
  const host = await admit(trapModule(kind));
  const err = new Uint8Array(4), buf = new Uint8Array([1, 2, 3]);
  const r = {};
  const h1 = host.call('make', err);
  r.counts = [host.call('bump', h1), host.call('bump', h1)];
  host.call('stamp', h1, buf); r.stamped = buf[0];
  buf[0] = 1;
  try { host.call('trap', h1, buf); r.trap = 'returned'; } catch (e) { r.trap = e.message; }
  r.loan_after_trap = Array.from(buf);
  try { host.call('bump', h1); r.orphan = 'accepted'; } catch (e) { r.orphan = e.message; }
  const h2 = host.call('make', err);
  r.generation = host.generation();
  r.fresh = host.call('bump', h2);
  r.importing = await admit(trapModule(kind, true)).then(() => 'admitted', (e) => e.message);
  return r;
}
