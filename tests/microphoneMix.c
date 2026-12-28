// 仅内存信号，编译时不链接 Core Audio，不会打开任何音频设备。
#include "../server/microphone/mix.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static Mix m;
static float out[24000 * 2], mic[4800 * 2];
static int16_t voice[4800];

static void reset(void) {
    memset(&m, 0, sizeof(m));
    m.rate = 48000;
    m.lowK = .0385f;
    m.highK = .2502f;
    atomic_store(&m.micGain, 100);
    atomic_store(&m.voiceGain, 10000);
    for (int i = 0; i < 4800; i++) {
        mic[2*i] = .125f;
        mic[2*i + 1] = .375f;
        voice[i] = 8192;
    }
}
static void feed(void) {
    double p = 0;
    enqueue(&m, true, mic, 480, 2, 48000, &m.phase);
    enqueue(&m, false, voice, 480, 1, 48000, &p);
}
static void check(int index, float x) {
    assert(fabsf(out[index * 2] - x) < .0001f);
    assert(out[index * 2 + 1] == out[index * 2]);
}

int main(void) {
    reset();
    feed();
    renderMix(&m, out, 480);
    check(100, .50f);
    assert(atomic_load(&m.outputPeak) >= 32767);
    assert((atomic_load(&m.bands) >> 48) > 30000);
    atomic_store(&m.micGain, 0);
    feed();
    renderMix(&m, out, 480);
    check(100, .25f);
    atomic_store(&m.micGain, 50);
    atomic_store(&m.voiceGain, 0);
    feed();
    renderMix(&m, out, 480);
    check(100, .125f);
    reset();
    feed();
    atomic_fetch_add(&m.voice.epoch, 1);
    atomic_fetch_add(&m.mic.epoch, 1);
    renderMix(&m, out, 480);
    check(0, 0);
    check(479, 0);
    for (int i = 0; i < 20; i++) feed();
    assert(depth(&m.mic) <= 2880 && depth(&m.voice) <= 5760);
    renderMix(&m, out, 6000);
    check(5999, 0);
    reset();
    double p = 0;
    assert(enqueue(&m, false, voice, 1600, 1, 16000, &p) >= 4800);
    renderMix(&m, out, 4800);
    check(4100, .25f);
    assert(depth(&m.voice) < 2);
    reset();
    p = 0;
    assert(enqueue(&m, false, voice, 2205, 1, 22050 * 1.5, &p) == 3200);
    renderMix(&m, out, 3300);
    check(3100, .25f);
    check(3299, 0);
    reset();
    for (int i = 0; i < 4800; i++) mic[i] = .25f;
    enqueue(&m, true, mic, 441, 1, 44100, &m.phase);
    renderMix(&m, out, 480);
    check(479, .25f);
    reset();
    atomic_store(&m.priority, true);
    for (int i = 0; i < 20; i++) { feed(); renderMix(&m, out, 480); }
    assert(atomic_load(&m.ducking));
    assert(out[420] > .25f && out[420] < .34f);
    for (int i = 0; i < 100; i++) {
        p = 0;
        enqueue(&m, false, voice, 480, 1, 48000, &p);
        renderMix(&m, out, 480);
    }
    assert(!atomic_load(&m.ducking) && out[420] > .249f);
    reset();
    for (int i = 0; i < 4800; i++) { mic[i] = i < 10 ? NAN : 1; voice[i] = 32767; }
    feed();
    renderMix(&m, out, 480);
    for (int i = 0; i < 960; i++) assert(isfinite(out[i]) && fabsf(out[i]) <= .98f);
    assert(out[420] > .90f);
    puts("mix passed");
}
