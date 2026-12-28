// 一个输入回调、一个控制线程各自生产一路声音，只有 BlackHole 的输出回调消费。
// 实时路径不分配内存、不等待锁。静音/取消时切换代号，旧缓冲即使稍后到达也不会播放。
#pragma once
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdatomic.h>

#define CAPACITY 32768u
typedef struct { float value; uint32_t epoch; } Sample;
typedef struct {
    Sample data[CAPACITY];
    _Atomic uint32_t head, tail, epoch;
} Queue;
typedef struct {
    uint32_t rate;
    Queue mic, voice;
    _Atomic uint32_t micGain, voiceGain, micPeak, voicePeak, outputPeak;
    _Atomic uint64_t bands;
    _Atomic bool priority, ducking;
    // 仅由输入回调访问，停用输入后可以重置。
    double phase;
    float previous;
    // 仅输出回调访问。
    float envelope, attenuation, slow, fast, lowK, highK;
    uint32_t hold;
} Mix;

static inline float clean(float x) {
    return isfinite(x) ? fmaxf(-1, fminf(1, x)) : 0;
}

static inline uint32_t depth(Queue *q) {
    uint32_t tail = atomic_load(&q->tail);
    return atomic_load(&q->head) - tail;
}

// 单一生产者，写完整块后一次性发布。
static inline unsigned enqueue(Mix *mix, bool microphone, const void *data, unsigned frames,
                               unsigned channels, double rate, double *position) {
    Queue *q = microphone ? &mix->mic : &mix->voice;
    uint32_t epoch = atomic_load(&q->epoch);
    uint32_t head = atomic_load(&q->head), tail = atomic_load(&q->tail);
    uint32_t max = microphone ? mix->rate * 60 / 1000 : mix->rate * 120 / 1000;
    double step = rate / mix->rate;
    if (microphone) {
        // USB 和虚拟声卡的时钟可能微有不同。以 18 ms 为目标深度，限制校正幅度。
        double drift = ((double)(head - tail) / mix->rate - .018) * .1;
        step *= 1 + fmax(-.002, fmin(.002, drift));
    }
    double p = *position;
    unsigned n = 0;
    while (p < frames && head - tail < max && head - tail < CAPACITY) {
        unsigned i = (unsigned)p;
        float a, b;
        if (microphone) {
            const float *samples = data;
            unsigned j = i * channels;
            a = i ? clean(samples[j - channels]) : mix->previous;
            b = clean(samples[j]);
            if (channels == 2) {
                if (i) a = .5f * (a + clean(samples[j - 1]));
                b = .5f * (b + clean(samples[j + 1]));
            }
        } else {
            const int16_t *samples = data;
            a = samples[i] / 32768.f;
            b = i + 1 < frames ? samples[i + 1] / 32768.f : a;
        }
        q->data[head++ % CAPACITY] = (Sample){ a + (b - a) * (float)(p - i), epoch };
        p += step;
        n++;
    }
    atomic_store(&q->head, head);
    if (microphone && frames) {
        const float *end = (const float *)data + frames * channels;
        mix->previous = channels == 1 ? clean(end[-1]) : .5f * (clean(end[-1]) + clean(end[-2]));
        p = fmax(0, p - frames);
    }
    *position = p;
    return n;
}

static inline float take(Queue *q, uint32_t epoch, uint32_t *tail, uint32_t head) {
    while (*tail != head) {
        Sample item = q->data[(*tail)++ % CAPACITY];
        if (epoch == item.epoch) return item.value;
    }
    return 0;
}

static inline void keepPeak(_Atomic uint32_t *peak, float value) {
    uint32_t scale = (uint32_t)(fminf(1, value) * 65535);
    uint32_t old = atomic_load(peak);
    while (old < scale && !atomic_compare_exchange_weak(peak, &old, scale)) {}
}

static inline float limited(float x) {
    float over = fabsf(x) - .8f;
    return over <= 0 ? x : copysignf(.8f + .18f * over / (.18f + over), x);
}

static inline uint64_t amplitude(double energy, unsigned frames) {
    return (uint64_t)(fmin(1, sqrt(energy / frames)) * 65535);
}

static inline void renderMix(Mix *m, float *stereo, unsigned frames) {
    if (!frames) return;
    uint32_t mt = atomic_load(&m->mic.tail), mh = atomic_load(&m->mic.head);
    uint32_t vt = atomic_load(&m->voice.tail), vh = atomic_load(&m->voice.head);
    uint32_t me = atomic_load(&m->mic.epoch), ve = atomic_load(&m->voice.epoch);
    float gain = atomic_load(&m->micGain) / 100.f, voice = atomic_load(&m->voiceGain) / 10000.f;
    bool priority = atomic_load(&m->priority);
    float micPeak = 0, voicePeak = 0, outPeak = 0;
    double total = 0, low = 0, mid = 0, high = 0;
    float s = m->slow, f = m->fast;
    for (unsigned i = 0; i < frames; i++) {
        float mic = take(&m->mic, me, &mt, mh) * gain;
        float tts = take(&m->voice, ve, &vt, vh) * voice;
        m->envelope += (fabsf(mic) - m->envelope) * (220.f / m->rate);
        if (!priority || !gain) m->hold = 0;
        else if (m->envelope > .012f) m->hold = m->rate / 4;
        else if (m->hold) m->hold--;
        float target = m->hold ? .72f : 0;
        m->attenuation += (target - m->attenuation) * ((target ? 100.f : 9.f) / m->rate);
        tts *= 1 - m->attenuation;
        float out = limited(mic + tts);
        stereo[2*i] = stereo[2*i + 1] = out;
        micPeak = fmaxf(micPeak, fabsf(mic));
        voicePeak = fmaxf(voicePeak, fabsf(tts));
        outPeak = fmaxf(outPeak, fabsf(out));
        s += m->lowK * (out - s);
        f += m->highK * (out - f);
        total += out * out;
        low += s * s;
        mid += (f - s) * (f - s);
        high += (out - f) * (out - f);
    }
    m->slow = s;
    m->fast = f;
    // 只回传最响一块的四个强度数值，语音球无须再次采集 BlackHole。
    uint64_t bands = amplitude(total, frames) << 48 | amplitude(low, frames) << 32 |
                     amplitude(mid, frames) << 16 | amplitude(high, frames);
    if (bands > atomic_load(&m->bands)) atomic_store(&m->bands, bands);
    atomic_store(&m->mic.tail, mt);
    atomic_store(&m->voice.tail, vt);
    atomic_store(&m->ducking, m->hold && voicePeak > 0);
    keepPeak(&m->micPeak, micPeak);
    keepPeak(&m->voicePeak, voicePeak);
    keepPeak(&m->outputPeak, outPeak);
}
