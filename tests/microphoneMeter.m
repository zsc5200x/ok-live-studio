// 用内存中的输入测试原生回调。只调用 capture，不启动音频单元，也不申请设备权限。
#import <AVFoundation/AVFoundation.h>
#include <assert.h>

static float sample;
static OSStatus fakeRender(AudioUnit unit, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *ts,
                           UInt32 bus, UInt32 frames, AudioBufferList *buffers) {
    assert(!unit && bus == 1 && buffers->mNumberBuffers == 1);
    AudioBuffer *out = &buffers->mBuffers[0];
    assert(out->mData && (uintptr_t)out->mData % 16 == 0);
    float *pcm = out->mData;
    for (UInt32 i = 0; i < frames * out->mNumberChannels; i++) pcm[i] = i % 2 ? sample : -sample;
    return noErr;
}

#define AudioUnitRender fakeRender
#define main unusedBridgeMain
#import "../server/microphone/bridge.m"
#undef main
#undef AudioUnitRender

int main(void) {
    static Bridge b;
    b.meterOnly = true;
    atomic_store(&b.expires, UINT64_MAX);
    for (b.channels = 1; b.channels <= 2; b.channels++) {
        const float samples[] = { 0, .00012f, .01f, .1f, 1, NAN };
        for (int i = 0; i < 6; ++i) {
            sample = samples[i];
            capture(&b, NULL, NULL, 1, 480, NULL);
            unsigned value = atomic_exchange(&b.mix.micPeak, 0);
            unsigned expected = isfinite(sample) ? (unsigned)(fmin(1, sample * 2.2) * 65535) : 0;
            assert(abs((int)value - (int)expected) <= 1);
            assert(atomic_load(&b.inputTick) && !atomic_load(&b.inputFailed));
            assert(!b.output && !depth(&b.mix.mic) && !depth(&b.mix.voice));
            for (unsigned j = 0; j < 480 * b.channels; j++) assert(b.buffer[j] == 0);
        }
    }
    atomic_store(&b.expires, 0);
    sample = 1;
    capture(&b, NULL, NULL, 1, 480, NULL);
    assert(!atomic_load(&b.mix.micPeak));
    puts("meter passed");
}
