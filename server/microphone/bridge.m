#import <AVFoundation/AVFoundation.h>
#import "devices.h"
#include "mix.h"
#include <poll.h>
#include <unistd.h>
#include <time.h>

static uint64_t now(void) { return clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1000000; }

static void emit(NSDictionary *item) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:item options:0 error:NULL];
    printf("%.*s\n", (int)data.length, (const char *)data.bytes);
}

typedef struct {
    AudioUnit input, output;
    UInt32 channels, inputRate;
    bool meterOnly;
    _Atomic uint64_t expires, inputTick, outputTick;
    _Atomic bool failed, inputFailed;
    _Alignas(16) float buffer[16384 * 2];
    Mix mix;
} Bridge;

static OSStatus capture(void *ref, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *ts,
                        UInt32 bus, UInt32 frames, AudioBufferList *unused) {
    Bridge *b = ref;
    if (!frames || now() >= atomic_load(&b->expires)) return noErr;
    AudioBufferList data = { 1, {{ b->channels, frames * b->channels * 4, b->buffer }} };
    if (frames > 16384 || AudioUnitRender(b->input, flags, ts, 1, frames, &data) ||
        data.mBuffers[0].mDataByteSize < frames * b->channels * 4) {
        atomic_store(&b->mix.micGain, 0);
        atomic_store(&b->inputFailed, true);
        return noErr;
    }
    if (b->meterOnly) {
        // 与浏览器分析器使用相同的短时均方根标度。只保留电平，不进入混音队列。
        UInt32 count = frames * b->channels;
        double energy = 0;
        for (UInt32 i = 0; i < count; ++i) {
            float value = clean(b->buffer[i]);
            energy += value * value;
        }
        keepPeak(&b->mix.micPeak, 2.2 * sqrt(energy / count));
        memset(b->buffer, 0, count * sizeof(float));
    } else if (atomic_load(&b->mix.micGain))
        enqueue(&b->mix, true, b->buffer, frames, b->channels, b->inputRate, &b->mix.phase);
    atomic_store(&b->inputTick, now());
    return noErr;
}

static OSStatus output(void *ref, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *ts,
                       UInt32 bus, UInt32 frames, AudioBufferList *out) {
    Bridge *b = ref;
    uint64_t time = now();
    bool valid = out && out->mNumberBuffers == 1 && out->mBuffers[0].mNumberChannels == 2 &&
                 out->mBuffers[0].mData && out->mBuffers[0].mDataByteSize >= frames * 8;
    if (!valid || time >= atomic_load(&b->expires) || atomic_load(&b->failed)) {
        atomic_store(&b->failed, true);
        if (out) for (UInt32 i = 0; i < out->mNumberBuffers; i++)
            if (out->mBuffers[i].mData) memset(out->mBuffers[i].mData, 0, out->mBuffers[i].mDataByteSize);
        *flags |= kAudioUnitRenderAction_OutputIsSilence;
        return noErr;
    }
    renderMix(&b->mix, out->mBuffers[0].mData, frames);
    atomic_store(&b->outputTick, time);
    return noErr;
}

static void releaseMic(Bridge *b) {
    atomic_store(&b->mix.micGain, 0);
    closeUnit(&b->input);
    atomic_store(&b->inputFailed, false);
    atomic_fetch_add(&b->mix.mic.epoch, 1);
    b->mix.phase = 0;
    b->mix.previous = 0;
    memset(b->buffer, 0, sizeof(b->buffer));
}

static bool current(NSDictionary *device, BOOL input) {
    return [describe([device[@"id"] unsignedIntValue], input) isEqual:device];
}

// 独立收音只创建绑定到实体设备的输入单元。父进程断开、停止续租、撤销权限时退出。
static void measure(Bridge *b, NSDictionary *mic) {
    if (!current(mic, YES)) { emit(@{@"error": @"input"}); return; }
    b->meterOnly = true;
    b->channels = [mic[@"channels"] unsignedIntValue];
    atomic_store(&b->expires, now() + 5500);
    if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] == AVAuthorizationStatusNotDetermined)
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {}];
    uint64_t check = 0, send = 0, started = 0;
    struct pollfd parent = { .fd = STDIN_FILENO, .events = POLLIN };
    for (;;) @autoreleasepool {
        int result = poll(&parent, 1, b->input ? 12 : 80);
        if (result < 0 && errno == EINTR) continue;
        uint64_t time = now();
        if (result < 0 || (parent.revents & (POLLERR | POLLHUP | POLLNVAL)) ||
            time >= atomic_load(&b->expires)) return;
        if (result) {
            char ping[256]; // 独立会话的服务端只允许写入心跳。
            if (read(STDIN_FILENO, ping, sizeof(ping)) <= 0) return;
            atomic_store(&b->expires, time + 5500);
        }
        if (atomic_load(&b->inputFailed)) { emit(@{@"error": @"input"}); return; }
        if (time >= check) {
            AVAuthorizationStatus permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
            if (!b->input && permission == AVAuthorizationStatusNotDetermined) {
                if (time >= send) { emit(@{@"type": @"waiting"}); send = time + 800; }
                continue;
            }
            if (permission != AVAuthorizationStatusAuthorized) { emit(@{@"error": @"permission"}); return; }
            if (!current(mic, YES) || (b->input && !boundTo(b->input, [mic[@"id"] unsignedIntValue]))) {
                emit(@{@"error": @"input"}); return;
            }
            if (!b->input) {
                b->input = makeUnit(mic, true, capture, b);
                if (!b->input || now() >= atomic_load(&b->expires) || AudioOutputUnitStart(b->input)) {
                    emit(@{@"error": @"unavailable"}); return;
                }
                started = now();
                send = 0;
            }
            check = time + 450;
        }
        uint64_t tick = atomic_load(&b->inputTick);
        if (time > (tick ? tick : started) + 1600) { emit(@{@"error": @"input"}); return; }
        if (tick && time >= send) {
            printf("%u\n", atomic_exchange(&b->mix.micPeak, 0));
            send = time + 45;
        }
    }
}

static void run(Bridge *b, NSDictionary *sink) {
    if (!safeOutput() || !current(sink, NO)) { emit(@{@"error": @"output"}); return; }
    Mix *m = &b->mix;
    m->rate = [sink[@"rate"] unsignedIntValue];
    m->lowK = 1 - exp(-2 * M_PI * 300 / m->rate);
    m->highK = 1 - exp(-2 * M_PI * 2200 / m->rate);
    b->output = makeUnit(sink, false, output, b);
    atomic_store(&b->outputTick, now());
    atomic_store(&b->expires, now() + 5500);
    if (!b->output || AudioOutputUnitStart(b->output)) { emit(@{@"error": @"output"}); return; }
    emit(@{@"type": @"ready"});
    NSMutableData *pending = [NSMutableData data];
    NSDictionary *mic = nil;
    NSData *voice = nil;
    unsigned request = 0, clip = 0, rate = 0;
    double position = 0, speed = 1;
    uint64_t check = 0, meter = 0;
    struct pollfd parent = { .fd = STDIN_FILENO, .events = POLLIN };
    for (;;) @autoreleasepool {
        int result = poll(&parent, 1, 15);
        if (result < 0 && errno == EINTR) continue;
        if (result < 0 || (parent.revents & (POLLERR | POLLHUP | POLLNVAL))) return;
        uint64_t time = now();
        if (atomic_load(&b->failed) || time >= atomic_load(&b->expires) ||
            time > atomic_load(&b->outputTick) + 1600) {
            emit(@{@"error": @"interrupted"}); return;
        }
        if (result) {
            char chunk[65536];
            ssize_t length = read(STDIN_FILENO, chunk, sizeof(chunk));
            if (length <= 0 || pending.length + length > 12 * 1024 * 1024) return;
            [pending appendBytes:chunk length:length];
            // Node 按行写入，长音频可分块到达，避免控制线程等待不完整的 JSON。
            if (memchr(chunk, '\n', length)) while (pending.length) {
                const char *bytes = pending.bytes, *line = memchr(bytes, '\n', pending.length);
                if (!line) break;
                NSUInteger n = line - bytes;
                NSData *data = [pending subdataWithRange:NSMakeRange(0, n)];
                [pending replaceBytesInRange:NSMakeRange(0, n + 1) withBytes:NULL length:0];
                NSDictionary *cmd = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
                if (![cmd isKindOfClass:NSDictionary.class]) return;
                NSString *action = cmd[@"action"];
                if ([action isEqual:@"beat"]) atomic_store(&b->expires, time + 5500);
                else if ([action isEqual:@"gain"]) {
                    atomic_store(&m->voiceGain, [cmd[@"speech"] unsignedIntValue]);
                    atomic_store(&m->priority, [cmd[@"priority"] boolValue]);
                    if (b->input && [cmd[@"request"] unsignedIntValue] == request) {
                        unsigned micGain = [cmd[@"mic"] unsignedIntValue];
                        if (!micGain || !atomic_load(&m->micGain)) atomic_fetch_add(&m->mic.epoch, 1);
                        atomic_store(&m->micGain, micGain);
                    }
                    speed = [cmd[@"speed"] doubleValue];
                } else if ([action isEqual:@"mic"]) {
                    releaseMic(b);
                    request = [cmd[@"request"] unsignedIntValue];
                    mic = cmd[@"input"] == NSNull.null ? nil : cmd[@"input"];
                    if (!mic) emit(@{@"type": @"mic", @"request": @(request), @"active": @NO});
                    else if (!current(mic, YES)) {
                        emit(@{@"type": @"mic", @"request": @(request), @"error": @"input"});
                        mic = nil;
                    } else if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] == AVAuthorizationStatusNotDetermined) {
                        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {}];
                    }
                } else if ([action isEqual:@"play"]) {
                    clip = [cmd[@"id"] unsignedIntValue];
                    voice = [[NSData alloc] initWithBase64EncodedString:cmd[@"pcm"] options:0];
                    rate = [cmd[@"rate"] unsignedIntValue];
                    position = 0;
                    atomic_fetch_add(&m->voice.epoch, 1);
                    if (!voice.length || rate < 8000 || rate > 192000) return;
                } else if ([action isEqual:@"cancel"] && clip == [cmd[@"id"] unsignedIntValue]) {
                    atomic_fetch_add(&m->voice.epoch, 1);
                    voice = nil;
                }
            }
        }
        if (time >= check || atomic_load(&b->inputFailed)) {
            if (!safeOutput() || !current(sink, NO) || !boundTo(b->output, [sink[@"id"] unsignedIntValue])) {
                emit(@{@"error": @"output"}); return;
            }
            if (b->input && (atomic_load(&b->inputFailed) || time > atomic_load(&b->inputTick) + 1600 ||
                !current(mic, YES) || !boundTo(b->input, [mic[@"id"] unsignedIntValue]))) {
                releaseMic(b);
                mic = nil;
                emit(@{@"type": @"mic", @"request": @(request), @"error": @"input"});
            }
            check = time + 450;
        }
        if (mic && !b->input) {
            AVAuthorizationStatus permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
            if (permission != AVAuthorizationStatusNotDetermined) {
                if (permission == AVAuthorizationStatusAuthorized && current(mic, YES) && safeOutput()) {
                    b->channels = [mic[@"channels"] unsignedIntValue];
                    b->inputRate = [mic[@"rate"] unsignedIntValue];
                    b->input = makeUnit(mic, true, capture, b);
                    atomic_store(&b->inputTick, now());
                    if (b->input && AudioOutputUnitStart(b->input)) closeUnit(&b->input);
                }
                if (b->input) {
                    // 刚打开的输入保持静音，等当前网页确认仍是这一次开麦请求才放行。
                    emit(@{@"type": @"mic", @"request": @(request), @"active": @YES});
                } else {
                    emit(@{@"type": @"mic", @"request": @(request),
                           @"error": permission == AVAuthorizationStatusAuthorized ? @"input" : @"permission"});
                    mic = nil;
                }
            }
        }
        if (voice) {
            unsigned frames = (unsigned)(voice.length / 2);
            if (position < frames)
                enqueue(m, false, voice.bytes, frames, 1, rate * speed, &position);
            else if (!depth(&m->voice)) {
                voice = nil;
                emit(@{@"type": @"done", @"id": @(clip)});
            }
        }
        if (time >= meter) {
            uint64_t v = atomic_exchange(&m->bands, 0);
            printf("[%u,%u,%u,%u,%u,%u,%u,%u]\n", atomic_exchange(&m->micPeak, 0), atomic_exchange(&m->voicePeak, 0),
                   atomic_exchange(&m->outputPeak, 0), (unsigned)atomic_load(&m->ducking),
                   (unsigned)(v >> 48), (unsigned)(v >> 32) & 65535, (unsigned)(v >> 16) & 65535, (unsigned)v & 65535);
            meter = time + 65;
        }
    }
}

int main(int argc, char **argv) {
    @autoreleasepool {
        setvbuf(stdout, NULL, _IOLBF, 0);
        signal(SIGPIPE, SIG_IGN);
        if (argc == 2 && !strcmp(argv[1], "--devices")) {
            NSDictionary *info = devices();
            if (!info) return 1;
            emit(info);
            return 0;
        }
        if (argc != 3) return 1;
        bool meter = !strcmp(argv[1], "--meter");
        if (!meter && strcmp(argv[1], "--output")) return 1;
        NSData *data = [NSData dataWithBytes:argv[2] length:strlen(argv[2])];
        NSDictionary *device = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
        if (![device isKindOfClass:NSDictionary.class]) return 1;
        Bridge *b = calloc(1, sizeof(Bridge));
        if (!b) return 1;
        if (meter) measure(b, device);
        else run(b, device);
        atomic_store(&b->expires, 0);
        releaseMic(b);
        closeUnit(&b->output);
        free(b);
    }
    return 0;
}
