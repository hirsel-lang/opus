#include "native.h"
#include "config.h"

#include <limits.h>
#include <opus.h>
#include <stddef.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>

#ifndef HOPUS_PREFIX
#define HOPUS_PREFIX hopus_
#endif
#define HOPUS_CAT2(a, b) a##b
#define HOPUS_CAT(a, b) HOPUS_CAT2(a, b)
#define HOPUS_FN(name) HOPUS_CAT(HOPUS_PREFIX, name)

#define HOPUS_SAMPLE_RATE 48000
#define HOPUS_MAX_SINGLE_FRAME_SAMPLES 2880u
#define HOPUS_MAX_DECODE_SAMPLES 5760u
/* One maximum stereo float decode and a 1275-byte packet, aligned by FFI-12. */
#define HOPUS_PCM_LOAN_BYTES (HOPUS_MAX_DECODE_SAMPLES * 2u * 4u + 1280u)

/* The contained runtime funds this storage when it instantiates the module.
 * Larger caller buffers still use the ordinarily funded growth path. */
uint32_t HOPUS_FN(loan_area)(uint32_t bytes)
{
    static _Alignas(8) uint8_t pcm_loans[HOPUS_PCM_LOAN_BYTES];
    if (bytes <= sizeof(pcm_loans))
        return (uint32_t)(uintptr_t)pcm_loans;

    static void *loans;
    static uint32_t capacity;
    if (bytes > capacity) {
        void *next = realloc(loans, bytes);
        if (!next)
            return 0;
        loans = next;
        capacity = bytes;
    }
    return (uint32_t)(uintptr_t)loans;
}

/* Opus's own version prints before it aborts, which would import WASI file
 * functions. The guest has no files, so a failed internal check only traps. */
_Noreturn void celt_fatal(const char *str, const char *file, int line)
{
    (void)str, (void)file, (void)line;
    __builtin_trap();
}

static void write_i32_le(uint8_t *out, uint32_t len, int32_t value)
{
    if (len < 4) return;
    uint32_t bits = (uint32_t)value;
    out[0] = (uint8_t)(bits & 0xffu);
    out[1] = (uint8_t)((bits >> 8) & 0xffu);
    out[2] = (uint8_t)((bits >> 16) & 0xffu);
    out[3] = (uint8_t)((bits >> 24) & 0xffu);
}

static int valid_single_frame_samples(uint32_t samples)
{
    return samples == 120u || samples == 240u || samples == 480u ||
           samples == 960u || samples == 1920u || samples == 2880u;
}

void *HOPUS_FN(encoder_create)(int32_t channels, uint8_t *err_ptr, uint32_t err_len)
{
    int err = OPUS_BAD_ARG;
    if (channels != 1 && channels != 2) {
        write_i32_le(err_ptr, err_len, OPUS_BAD_ARG);
        return NULL;
    }
    OpusEncoder *enc = opus_encoder_create(HOPUS_SAMPLE_RATE, (int)channels,
                                           OPUS_APPLICATION_VOIP, &err);
    if (!enc) {
        write_i32_le(err_ptr, err_len, err < 0 ? err : OPUS_ALLOC_FAIL);
        return NULL;
    }
    write_i32_le(err_ptr, err_len, OPUS_OK);
    return enc;
}

void HOPUS_FN(encoder_destroy)(void *enc)
{
    opus_encoder_destroy((OpusEncoder *)enc);
}

void *HOPUS_FN(decoder_create)(int32_t channels, uint8_t *err_ptr, uint32_t err_len)
{
    int err = OPUS_BAD_ARG;
    if (channels != 1 && channels != 2) {
        write_i32_le(err_ptr, err_len, OPUS_BAD_ARG);
        return NULL;
    }
    OpusDecoder *dec = opus_decoder_create(HOPUS_SAMPLE_RATE, (int)channels, &err);
    if (!dec) {
        write_i32_le(err_ptr, err_len, err < 0 ? err : OPUS_ALLOC_FAIL);
        return NULL;
    }
    write_i32_le(err_ptr, err_len, OPUS_OK);
    return dec;
}

void HOPUS_FN(decoder_destroy)(void *dec)
{
    opus_decoder_destroy((OpusDecoder *)dec);
}

int32_t HOPUS_FN(decoder_reset)(void *dec)
{
    if (!dec)
        return OPUS_BAD_ARG;
    return opus_decoder_ctl((OpusDecoder *)dec, OPUS_RESET_STATE);
}

int32_t HOPUS_FN(encode_i16)(void *enc, uint32_t channels, uint32_t frame_samples,
                             const uint8_t *pcm_ptr, uint32_t pcm_len,
                             uint8_t *out_ptr, uint32_t out_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples))
        return OPUS_BAD_ARG;
    uint64_t expected_bytes = (uint64_t)frame_samples * channels * sizeof(opus_int16);
    if (pcm_len != expected_bytes)
        return OPUS_BAD_ARG;
    if (out_len == 0)
        return OPUS_BUFFER_TOO_SMALL;
    if (out_len > (uint64_t)INT32_MAX)
        out_len = (uint64_t)INT32_MAX;

    if (((uintptr_t)pcm_ptr % _Alignof(opus_int16)) == 0) {
        return opus_encode((OpusEncoder *)enc, (const opus_int16 *)pcm_ptr,
                           (int)frame_samples, out_ptr, (opus_int32)out_len);
    }
    opus_int16 aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    memcpy(aligned, pcm_ptr, (size_t)expected_bytes);
    return opus_encode((OpusEncoder *)enc, aligned, (int)frame_samples,
                       out_ptr, (opus_int32)out_len);
}

int32_t HOPUS_FN(encode_f32)(void *enc, uint32_t channels, uint32_t frame_samples,
                             const uint8_t *pcm_ptr, uint32_t pcm_len,
                             uint8_t *out_ptr, uint32_t out_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples))
        return OPUS_BAD_ARG;
    uint64_t expected_bytes = (uint64_t)frame_samples * channels * sizeof(float);
    if (pcm_len != expected_bytes)
        return OPUS_BAD_ARG;
    if (out_len == 0)
        return OPUS_BUFFER_TOO_SMALL;
    if (out_len > (uint64_t)INT32_MAX)
        out_len = (uint64_t)INT32_MAX;

    if (((uintptr_t)pcm_ptr % _Alignof(float)) == 0) {
        return opus_encode_float((OpusEncoder *)enc, (const float *)pcm_ptr,
                                 (int)frame_samples, out_ptr, (opus_int32)out_len);
    }
    float aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    memcpy(aligned, pcm_ptr, (size_t)expected_bytes);
    return opus_encode_float((OpusEncoder *)enc, aligned, (int)frame_samples,
                             out_ptr, (opus_int32)out_len);
}

int32_t HOPUS_FN(decode_i16)(void *dec, uint32_t channels, uint32_t max_samples,
                             const uint8_t *packet_ptr, uint32_t packet_len,
                             int32_t fec, uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || max_samples == 0 ||
        max_samples > HOPUS_MAX_DECODE_SAMPLES || (fec != 0 && fec != 1))
        return OPUS_BAD_ARG;
    if (packet_len == 0 || packet_len > (uint64_t)INT32_MAX)
        return OPUS_INVALID_PACKET;
    uint64_t needed_bytes = (uint64_t)max_samples * channels * sizeof(opus_int16);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(opus_int16)) == 0) {
        return opus_decode((OpusDecoder *)dec, packet_ptr, (opus_int32)packet_len,
                           (opus_int16 *)pcm_ptr, (int)max_samples, (int)fec);
    }
    opus_int16 aligned[HOPUS_MAX_DECODE_SAMPLES * 2u];
    int32_t rc = opus_decode((OpusDecoder *)dec, packet_ptr, (opus_int32)packet_len,
                             aligned, (int)max_samples, (int)fec);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(opus_int16)));
    }
    return rc;
}

int32_t HOPUS_FN(decode_plc_i16)(void *dec, uint32_t channels, uint32_t frame_samples,
                                 uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples))
        return OPUS_BAD_ARG;
    uint64_t needed_bytes = (uint64_t)frame_samples * channels * sizeof(opus_int16);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(opus_int16)) == 0) {
        return opus_decode((OpusDecoder *)dec, NULL, 0,
                           (opus_int16 *)pcm_ptr, (int)frame_samples, 0);
    }
    opus_int16 aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    int32_t rc = opus_decode((OpusDecoder *)dec, NULL, 0,
                             aligned, (int)frame_samples, 0);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(opus_int16)));
    }
    return rc;
}

int32_t HOPUS_FN(decode_f32)(void *dec, uint32_t channels, uint32_t max_samples,
                             const uint8_t *packet_ptr, uint32_t packet_len,
                             int32_t fec, uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || max_samples == 0 ||
        max_samples > HOPUS_MAX_DECODE_SAMPLES || (fec != 0 && fec != 1))
        return OPUS_BAD_ARG;
    if (packet_len == 0 || packet_len > (uint64_t)INT32_MAX)
        return OPUS_INVALID_PACKET;
    uint64_t needed_bytes = (uint64_t)max_samples * channels * sizeof(float);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(float)) == 0) {
        return opus_decode_float((OpusDecoder *)dec, packet_ptr, (opus_int32)packet_len,
                                 (float *)pcm_ptr, (int)max_samples, (int)fec);
    }
    float aligned[HOPUS_MAX_DECODE_SAMPLES * 2u];
    int32_t rc = opus_decode_float((OpusDecoder *)dec, packet_ptr, (opus_int32)packet_len,
                                   aligned, (int)max_samples, (int)fec);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(float)));
    }
    return rc;
}

int32_t HOPUS_FN(decode_plc_f32)(void *dec, uint32_t channels, uint32_t frame_samples,
                                 uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples))
        return OPUS_BAD_ARG;
    uint64_t needed_bytes = (uint64_t)frame_samples * channels * sizeof(float);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(float)) == 0) {
        return opus_decode_float((OpusDecoder *)dec, NULL, 0,
                                 (float *)pcm_ptr, (int)frame_samples, 0);
    }
    float aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    int32_t rc = opus_decode_float((OpusDecoder *)dec, NULL, 0,
                                   aligned, (int)frame_samples, 0);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(float)));
    }
    return rc;
}

int32_t HOPUS_FN(set_bitrate)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_BITRATE((opus_int32)value));
}

int32_t HOPUS_FN(set_complexity)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_COMPLEXITY((opus_int32)value));
}

int32_t HOPUS_FN(set_fec)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_INBAND_FEC((opus_int32)value));
}

int32_t HOPUS_FN(set_dtx)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_DTX((opus_int32)value));
}

int32_t HOPUS_FN(set_packet_loss_percent)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_PACKET_LOSS_PERC((opus_int32)value));
}

int32_t HOPUS_FN(get_lookahead)(void *enc)
{
    opus_int32 lookahead = 0;
    int rc = opus_encoder_ctl((OpusEncoder *)enc, OPUS_GET_LOOKAHEAD(&lookahead));
    return rc < 0 ? rc : (int32_t)lookahead;
}

int32_t HOPUS_FN(set_dred_duration)(void *enc, int32_t value)
{
    return opus_encoder_ctl((OpusEncoder *)enc, OPUS_SET_DRED_DURATION((opus_int32)value));
}

int32_t HOPUS_FN(decoder_set_complexity)(void *dec, int32_t value)
{
#ifndef ENABLE_DEEP_PLC
    if (value >= 5 && value <= 10)
        return OPUS_UNIMPLEMENTED;
#endif
    return opus_decoder_ctl((OpusDecoder *)dec, OPUS_SET_COMPLEXITY((opus_int32)value));
}

void *HOPUS_FN(dred_decoder_create)(uint8_t *err_ptr, uint32_t err_len)
{
#ifndef ENABLE_DRED
    write_i32_le(err_ptr, err_len, OPUS_UNIMPLEMENTED);
    return NULL;
#else
    int err = OPUS_ALLOC_FAIL;
    OpusDREDDecoder *dred_dec = opus_dred_decoder_create(&err);
    if (!dred_dec) {
        write_i32_le(err_ptr, err_len, err < 0 ? err : OPUS_ALLOC_FAIL);
        return NULL;
    }
    write_i32_le(err_ptr, err_len, OPUS_OK);
    return dred_dec;
#endif
}

void HOPUS_FN(dred_decoder_destroy)(void *dred_dec)
{
    opus_dred_decoder_destroy((OpusDREDDecoder *)dred_dec);
}

void *HOPUS_FN(dred_alloc)(uint8_t *err_ptr, uint32_t err_len)
{
    int err = OPUS_ALLOC_FAIL;
    OpusDRED *dred = opus_dred_alloc(&err);
    if (!dred) {
        write_i32_le(err_ptr, err_len, err < 0 ? err : OPUS_ALLOC_FAIL);
        return NULL;
    }
    write_i32_le(err_ptr, err_len, OPUS_OK);
    return dred;
}

void HOPUS_FN(dred_free)(void *dred)
{
    opus_dred_free((OpusDRED *)dred);
}

/* Parses the DRED extension of `packet` into `dred`, decoding at most
   `max_dred_samples` (at 48 kHz) of redundancy without deferral. Returns the
   number of samples of redundancy available before the packet's first sample
   (0 when the packet carries no DRED) and writes `dred_end` to `end_ptr`. */
int32_t HOPUS_FN(dred_parse)(void *dred_dec, void *dred, const uint8_t *packet_ptr,
                             uint32_t packet_len, uint32_t max_dred_samples,
                             uint8_t *end_ptr, uint32_t end_len)
{
    if (packet_len == 0 || packet_len > (uint64_t)INT32_MAX)
        return OPUS_INVALID_PACKET;
    if (max_dred_samples == 0 || max_dred_samples > (uint32_t)INT32_MAX / 100u)
        return OPUS_BAD_ARG;
    int dred_end = 0;
    int rc = opus_dred_parse((OpusDREDDecoder *)dred_dec, (OpusDRED *)dred, packet_ptr,
                             (opus_int32)packet_len, (opus_int32)max_dred_samples,
                             HOPUS_SAMPLE_RATE, &dred_end, 0);
    write_i32_le(end_ptr, end_len, rc < 0 ? 0 : dred_end);
    return rc;
}

int32_t HOPUS_FN(dred_decode_i16)(void *dec, void *dred, uint32_t channels, uint32_t dred_offset,
                                  uint32_t frame_samples, uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples) ||
        dred_offset == 0 || dred_offset > (uint32_t)INT32_MAX)
        return OPUS_BAD_ARG;
    uint64_t needed_bytes = (uint64_t)frame_samples * channels * sizeof(opus_int16);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(opus_int16)) == 0) {
        return opus_decoder_dred_decode((OpusDecoder *)dec, (const OpusDRED *)dred,
                                        (opus_int32)dred_offset, (opus_int16 *)pcm_ptr,
                                        (opus_int32)frame_samples);
    }
    opus_int16 aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    int32_t rc = opus_decoder_dred_decode((OpusDecoder *)dec, (const OpusDRED *)dred,
                                          (opus_int32)dred_offset, aligned,
                                          (opus_int32)frame_samples);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(opus_int16)));
    }
    return rc;
}

int32_t HOPUS_FN(dred_decode_f32)(void *dec, void *dred, uint32_t channels, uint32_t dred_offset,
                                  uint32_t frame_samples, uint8_t *pcm_ptr, uint32_t pcm_len)
{
    if ((channels != 1u && channels != 2u) || !valid_single_frame_samples(frame_samples) ||
        dred_offset == 0 || dred_offset > (uint32_t)INT32_MAX)
        return OPUS_BAD_ARG;
    uint64_t needed_bytes = (uint64_t)frame_samples * channels * sizeof(float);
    if (pcm_len < needed_bytes)
        return OPUS_BUFFER_TOO_SMALL;

    if (((uintptr_t)pcm_ptr % _Alignof(float)) == 0) {
        return opus_decoder_dred_decode_float((OpusDecoder *)dec, (const OpusDRED *)dred,
                                              (opus_int32)dred_offset, (float *)pcm_ptr,
                                              (opus_int32)frame_samples);
    }
    float aligned[HOPUS_MAX_SINGLE_FRAME_SAMPLES * 2u];
    int32_t rc = opus_decoder_dred_decode_float((OpusDecoder *)dec, (const OpusDRED *)dred,
                                                (opus_int32)dred_offset, aligned,
                                                (opus_int32)frame_samples);
    if (rc > 0) {
        memcpy(pcm_ptr, aligned, (size_t)((uint64_t)rc * channels * sizeof(float)));
    }
    return rc;
}
