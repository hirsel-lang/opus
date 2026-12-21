// hirsel.ai/opus_native for the browser: the same contained opus.wasm, pin and
// checks as opus_native.hirsel, called through the contained host.
import { containedModule } from './contained.js';

export const SAMPLE_RATE = 48000;
export const DRED_MAX_DURATION_FRAMES = 104;
export const DECODER_COMPLEXITY_DEEP_PLC = 5;
export const DECODER_COMPLEXITY_LACE = 6;
export const DECODER_COMPLEXITY_NOLACE = 7;
// The pin in hirsel.hdata's foreign table for native/opus.wasm.
export const OPUS_WASM_SHA256 = '05229362b2f8a236ff4264311fa00346c8e83aa44c60ed45078107c90ac4718c';

const NAMES = { [-1]: 'BadArg', [-2]: 'BufferTooSmall', [-3]: 'InternalError', [-4]: 'InvalidPacket',
  [-5]: 'Unimplemented', [-6]: 'InvalidState', [-7]: 'AllocFail' };

export class OpusError extends Error {
  constructor(code) { super(NAMES[code] ?? `Unknown(${code})`); this.code = code; this.kind = NAMES[code] ?? 'Unknown'; }
}

const VALID_FRAMES = new Set([120, 240, 480, 960, 1920, 2880]);
export const isValidFrameSamples = (n) => VALID_FRAMES.has(n);

function singleFrame(len, channels, sampleBytes) {
  const stride = channels * sampleBytes;
  if (len === 0 || len % stride) throw new OpusError(-1);
  const samples = len / stride;
  if (!VALID_FRAMES.has(samples)) throw new OpusError(-1);
  return samples;
}

function decodeBuffer(len, channels, sampleBytes) {
  const stride = channels * sampleBytes;
  if (len === 0 || len % stride) throw new OpusError(-1);
  const samples = len / stride;
  if (samples === 0 || samples > 5760 || samples % 120) throw new OpusError(-1);
  return samples;
}

const status = (rc) => { if (rc < 0) throw new OpusError(rc); };
const count = (rc) => { if (rc < 0) throw new OpusError(rc); return rc; };
const bytesOf = (a) => (a instanceof Uint8Array ? a : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

// Loads and admits the module. `source` is the module's bytes or a URL.
export async function loadOpus(source) {
  const bytes = typeof source === 'string' || source instanceof URL
    ? await (await fetch(source)).arrayBuffer() : source;
  const host = await containedModule(bytes, { sha256: OPUS_WASM_SHA256, prefix: 'hopus_' });
  const err = new Uint8Array(4);
  const errCode = () => { const c = new DataView(err.buffer).getInt32(0, true); return c < 0 ? c : -7; };
  const create = (fn, ...args) => {
    const p = host.call(fn, ...args, err);
    if (!p) throw new OpusError(errCode());
    return p;
  };
  const chans = (c) => { if (c !== 'Mono' && c !== 'Stereo') throw new TypeError('channels is Mono or Stereo'); return c === 'Mono' ? 1 : 2; };

  return {
    host,
    encoder(channels) { const ch = chans(channels); return { p: create('encoder_create', ch), channels: ch }; },
    decoder(channels) { const ch = chans(channels); return { p: create('decoder_create', ch), channels: ch }; },
    destroyEncoder(enc) { host.call('encoder_destroy', enc.p); },
    destroyDecoder(dec) { host.call('decoder_destroy', dec.p); },
    encode(enc, pcm, out) {
      const samples = singleFrame(bytesOf(pcm).length, enc.channels, 2);
      if (out.length === 0) throw new OpusError(-2);
      return count(host.call('encode_i16', enc.p, enc.channels, samples, bytesOf(pcm), out));
    },
    encodeF32(enc, pcm, out) {
      const samples = singleFrame(bytesOf(pcm).length, enc.channels, 4);
      if (out.length === 0) throw new OpusError(-2);
      return count(host.call('encode_f32', enc.p, enc.channels, samples, bytesOf(pcm), out));
    },
    // `packet` null runs packet loss concealment for `pcm`'s frame duration.
    decode(dec, packet, pcm) { return decodeAny(dec, packet, bytesOf(pcm), 2, 'i16'); },
    decodeF32(dec, packet, pcm) { return decodeAny(dec, packet, bytesOf(pcm), 4, 'f32'); },
    decodeFec(dec, next, pcm) { return fec(dec, next, bytesOf(pcm), 2, 'i16'); },
    decodeFecF32(dec, next, pcm) { return fec(dec, next, bytesOf(pcm), 4, 'f32'); },
    setBitrate: (enc, v) => status(host.call('set_bitrate', enc.p, v)),
    setComplexity: (enc, v) => status(host.call('set_complexity', enc.p, v)),
    setFec: (enc, on) => status(host.call('set_fec', enc.p, on ? 1 : 0)),
    setDtx: (enc, on) => status(host.call('set_dtx', enc.p, on ? 1 : 0)),
    setPacketLossPercent: (enc, v) => status(host.call('set_packet_loss_percent', enc.p, v)),
    lookahead: (enc) => count(host.call('get_lookahead', enc.p)),
    setDredDuration: (enc, v) => status(host.call('set_dred_duration', enc.p, v)),
    setDecoderComplexity: (dec, v) => status(host.call('decoder_set_complexity', dec.p, v)),
    decoderReset: (dec) => status(host.call('decoder_reset', dec.p)),
    dredDecoder() { return { p: create('dred_decoder_create') }; },
    dred() { return { p: create('dred_alloc') }; },
    destroyDredDecoder(d) { host.call('dred_decoder_destroy', d.p); },
    destroyDred(d) { host.call('dred_free', d.p); },
    dredParse(dd, state, packet, maxSamples) {
      if (packet.length === 0) throw new OpusError(-4);
      if (maxSamples === 0 || maxSamples > 49920) throw new OpusError(-1);
      const end = new Uint8Array(4);
      const available = count(host.call('dred_parse', dd.p, state.p, packet, maxSamples, end));
      return { available, end: new DataView(end.buffer).getUint32(0, true) };
    },
    decodeDred(dec, state, offset, pcm) { return dred(dec, state, offset, bytesOf(pcm), 2, 'i16'); },
    decodeDredF32(dec, state, offset, pcm) { return dred(dec, state, offset, bytesOf(pcm), 4, 'f32'); },
  };

  function decodeAny(dec, packet, pcm, sampleBytes, kind) {
    if (packet === null) {
      const samples = singleFrame(pcm.length, dec.channels, sampleBytes);
      return count(host.call(`decode_plc_${kind}`, dec.p, dec.channels, samples, pcm));
    }
    const max = decodeBuffer(pcm.length, dec.channels, sampleBytes);
    if (packet.length === 0) throw new OpusError(-4);
    return count(host.call(`decode_${kind}`, dec.p, dec.channels, max, packet, 0, pcm));
  }
  function fec(dec, next, pcm, sampleBytes, kind) {
    const samples = singleFrame(pcm.length, dec.channels, sampleBytes);
    if (next.length === 0) throw new OpusError(-4);
    return count(host.call(`decode_${kind}`, dec.p, dec.channels, samples, next, 1, pcm));
  }
  function dred(dec, state, offset, pcm, sampleBytes, kind) {
    const samples = singleFrame(pcm.length, dec.channels, sampleBytes);
    if (offset === 0 || offset > 49920) throw new OpusError(-1);
    return count(host.call(`dred_decode_${kind}`, dec.p, state.p, dec.channels, offset, samples, pcm));
  }
}
