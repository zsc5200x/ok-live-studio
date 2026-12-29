// 仅调用电平回调，所有输入都在内存中构造，不枚举或打开声卡。
#include <assert.h>
#define main unusedSpeakerMain
#import "../server/speaker/meter.m"
#undef main

static uint64_t measureBlock(Meter *meter, float *data, unsigned frames, unsigned channels) {
    AudioBufferList input = {
        .mNumberBuffers = 1,
        .mBuffers = {{ channels, frames * channels * sizeof(float), data }},
    };
    assert(measure(0, NULL, &input, NULL, NULL, NULL, meter) == noErr);
    return atomic_exchange(&meter->peak, 0);
}

int main(void) {
    enum { frames = 2400 };
    const double sampleRate = 48000;
    float data[frames * 2];
    const Meter initial = { .lowK = 1 - exp(-2 * M_PI * 300 / sampleRate),
                            .highK = 1 - exp(-2 * M_PI * 2200 / sampleRate) };
    Meter meter = initial;
    memset(data, 0, sizeof(data));
    assert(measureBlock(&meter, data, frames, 2) == 0);
    // 虚拟声卡切换采样格式时即使出现异常值，也不应产生峰值或污染后续频段。
    data[0] = NAN;
    data[1] = INFINITY;
    assert(measureBlock(&meter, data, frames, 2) == 0);
    for (unsigned i = 0; i < frames; ++i) data[i] = .001f;
    assert((measureBlock(&meter, data, frames, 1) >> 48) == 66);
    assert(isfinite(meter.slow[0]) && isfinite(meter.fast[1]));

    const double frequencies[] = { 80, 900, 8000 };
    for (unsigned band = 0; band < 3; ++band) {
        Meter stereo = initial;
        for (unsigned i = 0; i < frames; ++i) {
            data[2 * i] = .5f * sin(2 * M_PI * frequencies[band] * i / sampleRate);
            data[2 * i + 1] = -data[2 * i];
        }
        uint64_t result = measureBlock(&stereo, data, frames, 2);
        // 左右反相仍应保留能量，且目标频段的数值应最大。
        assert(abs((int)(result >> 48) - (int)lrint(.5 / sqrt(2) * 65535)) <= 1);
        unsigned bands[] = { (result >> 32) & 65535, (result >> 16) & 65535, result & 65535 };
        for (unsigned other = 0; other < 3; ++other)
            if (other != band) assert(bands[band] > bands[other]);
    }
    puts("output meter passed");
}
