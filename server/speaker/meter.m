#import <Foundation/Foundation.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <CommonCrypto/CommonDigest.h>
#include <math.h>
#include <poll.h>
#include <stdatomic.h>
#include <unistd.h>

static bool property(AudioObjectID object, AudioObjectPropertySelector selector,
                     AudioObjectPropertyScope scope, UInt32 size, void *value) {
    AudioObjectPropertyAddress key = { selector, scope, kAudioObjectPropertyElementMain };
    return AudioObjectGetPropertyData(object, &key, 0, NULL, &size, value) == noErr;
}

static NSString *textProperty(AudioObjectID object, AudioObjectPropertySelector selector) {
    CFStringRef value = NULL;
    property(object, selector, kAudioObjectPropertyScopeGlobal, sizeof(value), &value);
    return CFBridgingRelease(value);
}

static bool isDefaultOutput(AudioDeviceID device);

// 不把可能含有序列号、蓝牙地址的设备 UID 发给网页。设备重插后仍能按原来的 UID 匹配。
static NSString *outputKey(NSString *uid) {
    NSData *data = [uid dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *key = [NSMutableString string];
    for (int i = 0; i < 16; i++) [key appendFormat:@"%02x", digest[i]];
    return key;
}

static bool available(AudioDeviceID device) {
    UInt32 alive = 0, hidden = 0;
    property(device, kAudioDevicePropertyIsHidden, kAudioObjectPropertyScopeGlobal, sizeof(hidden), &hidden);
    if (hidden || !property(device, kAudioDevicePropertyDeviceIsAlive, kAudioObjectPropertyScopeGlobal,
                            sizeof(alive), &alive) || !alive) return false;
    AudioObjectPropertyAddress streams = { kAudioDevicePropertyStreams, kAudioDevicePropertyScopeOutput, 0 };
    UInt32 bytes = 0;
    return AudioObjectGetPropertyDataSize(device, &streams, 0, NULL, &bytes) == noErr && bytes > 0;
}

// 枚举只读取设备属性，不创建 tap。选择时重新匹配，找不到就停止，绝不改用默认输出。
static AudioDeviceID findOutput(NSString *key, NSMutableArray *outputs) {
    AudioObjectPropertyAddress devices = { kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal, 0 };
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &devices, 0, NULL, &size) != noErr) return 0;
    NSMutableData *list = [NSMutableData dataWithLength:size];
    AudioDeviceID *ids = list.mutableBytes;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &devices, 0, NULL, &size, ids) != noErr) return 0;
    for (UInt32 i = 0; i < size / sizeof(*ids); i++) {
        AudioDeviceID device = ids[i];
        if (!available(device)) continue;
        NSString *uid = textProperty(device, kAudioDevicePropertyDeviceUID);
        NSString *name = textProperty(device, kAudioObjectPropertyName);
        if (!uid.length || !name.length || [name isEqualToString:@"直播工作台语音球"]) continue;
        UInt32 transport = 0, source = 0;
        property(device, kAudioDevicePropertyTransportType, kAudioObjectPropertyScopeGlobal, sizeof(transport), &transport);
        NSString *kind = @"external";
        if (transport == kAudioDeviceTransportTypeBuiltIn) {
            property(device, kAudioDevicePropertyDataSource, kAudioDevicePropertyScopeOutput, sizeof(source), &source);
            if (source == 'ispk' || [uid localizedCaseInsensitiveContainsString:@"speaker"] ||
                [name localizedCaseInsensitiveContainsString:@"speaker"] || [name containsString:@"扬声器"]) kind = @"speaker";
        } else if (transport == kAudioDeviceTransportTypeVirtual || [name hasPrefix:@"BlackHole "]) {
            kind = @"virtual";
        } else if (transport == kAudioDeviceTransportTypeHDMI || transport == kAudioDeviceTransportTypeDisplayPort) {
            kind = @"display";
        }
        NSString *identifier = [kind isEqualToString:@"speaker"] ? @"built-in" : outputKey(uid);
        if ([identifier isEqualToString:key]) return device;
        [outputs addObject:@{ @"id": identifier, @"name": name, @"kind": kind, @"isDefault": @(isDefaultOutput(device)) }];
    }
    return 0;
}

typedef struct {
    float slow[2], fast[2], lowK, highK;
    _Atomic uint64_t peak;
} Meter;

static uint64_t level(double energy, unsigned count) {
    return (uint64_t)lrint(fmin(1, sqrt(energy / count)) * 65535);
}

// 实时线程只计量，不做 I/O、不分配内存。每个声道独立计算，避免反相立体声相消。
static OSStatus measure(AudioDeviceID device, const AudioTimeStamp *now, const AudioBufferList *input,
                        const AudioTimeStamp *inTime, AudioBufferList *out, const AudioTimeStamp *outTime, void *data) {
    Meter *m = data;
    double total = 0, low = 0, mid = 0, high = 0;
    unsigned count = 0, channel = 0;
    for (UInt32 b = 0; b < input->mNumberBuffers && channel < 2; b++) {
        const AudioBuffer *buf = &input->mBuffers[b];
        const Float32 *samples = buf->mData;
        unsigned n = buf->mDataByteSize / sizeof(Float32);
        if (!samples) continue;
        for (unsigned c = 0; c < buf->mNumberChannels && channel < 2; c++, channel++) {
            float s = m->slow[channel], f = m->fast[channel];
            for (unsigned i = c; i < n; i += buf->mNumberChannels) {
                // 异常样本不能污染滤波器状态，否则后续静音也会被计为满格。
                float x = isfinite(samples[i]) ? samples[i] : 0;
                s += m->lowK * (x - s);
                f += m->highK * (x - f);
                total += x * x;
                low += s * s;
                mid += (f - s) * (f - s);
                high += (x - f) * (x - f);
                count++;
            }
            m->slow[channel] = s;
            m->fast[channel] = f;
        }
    }
    if (count) {
        // 在两个界面刷新帧之间保留最响的一个音频块，避免漏掉很短的声音。
        uint64_t frame = (level(total, count) << 48) | (level(low, count) << 32) |
                         (level(mid, count) << 16) | level(high, count);
        uint64_t old = atomic_load(&m->peak);
        while (frame > old && !atomic_compare_exchange_weak(&m->peak, &old, frame)) {}
    }
    return noErr;
}

static bool isDefaultOutput(AudioDeviceID device) {
    AudioDeviceID current = 0;
    return property(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice,
                    kAudioObjectPropertyScopeGlobal, sizeof(current), &current) && current == device;
}

static void deviceInfo(AudioDeviceID device, bool selected) {
    @autoreleasepool {
        NSDictionary *info = @{ @"speaker": textProperty(device, kAudioObjectPropertyName) ?: @"音频输出",
                                @"isDefault": @(selected) };
        NSData *json = [NSJSONSerialization dataWithJSONObject:info options:0 error:NULL];
        printf("%.*s\n", (int)json.length, (const char *)json.bytes);
    }
}

static int streamLevels(AudioDeviceID device, NSString *uid, Meter *meter) {
    struct pollfd parent = { .fd = STDIN_FILENO, .events = POLLIN };
    bool selected = isDefaultOutput(device);
    deviceInfo(device, selected);
    unsigned silent = 0;
    UInt32 muted = 0;
    Float32 volume = 1;
    for (unsigned tick = 0; poll(&parent, 1, 32) == 0; tick++) {
        if (tick % 32 == 0) {
            @autoreleasepool {
                if (!available(device) || ![uid isEqualToString:textProperty(device, kAudioDevicePropertyDeviceUID)]) return 2;
            }
            bool current = isDefaultOutput(device);
            if (selected != current) {
                selected = current;
                deviceInfo(device, selected);
            }
        }
        if (tick % 4 == 0) {
            property(device, kAudioDevicePropertyMute, kAudioDevicePropertyScopeOutput, sizeof(muted), &muted);
            property(device, kAudioDevicePropertyVolumeScalar, kAudioDevicePropertyScopeOutput, sizeof(volume), &volume);
        }
        uint64_t v = atomic_exchange(&meter->peak, 0);
        if (muted || volume <= 0) v = 0;
        if (!v && silent++ % 30 != 0) continue;
        if (v) silent = 0;
        if (printf("[%u,%u,%u,%u]\n", (unsigned)(v >> 48), (unsigned)(v >> 32) & 65535,
                   (unsigned)(v >> 16) & 65535, (unsigned)v & 65535) < 0) break;
    }
    return 0;
}

static int run(NSString *key, BOOL probe) {
    AudioDeviceID device = findOutput(key, nil);
    NSString *uid = device ? textProperty(device, kAudioDevicePropertyDeviceUID) : nil;
    if (!uid.length) return 2;
    if (probe) { deviceInfo(device, isDefaultOutput(device)); return 0; }

    CATapDescription *desc = [[CATapDescription alloc] initExcludingProcesses:@[] andDeviceUID:uid withStream:0];
    desc.name = @"直播工作台语音球";
    desc.privateTap = YES;
    desc.muteBehavior = CATapUnmuted;
    AudioObjectID tap = 0, aggregate = 0;
    AudioDeviceIOProcID proc = NULL;
    if (AudioHardwareCreateProcessTap(desc, &tap) != noErr) return 3;
    int result = 4;
    AudioStreamBasicDescription format = {0};
    Meter meter = {0};
    NSDictionary *config = @{
        @kAudioAggregateDeviceNameKey: desc.name,
        @kAudioAggregateDeviceUIDKey: NSUUID.UUID.UUIDString,
        @kAudioAggregateDeviceIsPrivateKey: @YES,
        @kAudioAggregateDeviceTapListKey: @[ @{ @kAudioSubTapUIDKey: desc.UUID.UUIDString } ],
    };
    if (!property(tap, kAudioTapPropertyFormat, kAudioObjectPropertyScopeGlobal, sizeof(format), &format) ||
        format.mFormatID != kAudioFormatLinearPCM || !(format.mFormatFlags & kAudioFormatFlagIsFloat) ||
        format.mBitsPerChannel != 32 || format.mSampleRate < 8000) goto done;
    meter.lowK = 1 - exp(-2 * M_PI * 300 / format.mSampleRate);
    meter.highK = 1 - exp(-2 * M_PI * 2200 / format.mSampleRate);
    if (AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)config, &aggregate) != noErr) goto done;
    if (AudioDeviceCreateIOProcID(aggregate, measure, &meter, &proc) != noErr) goto done;
    if (AudioDeviceStart(aggregate, proc) != noErr) { result = 3; goto done; }
    result = streamLevels(device, uid, &meter);
    AudioDeviceStop(aggregate, proc);
done:
    if (proc) AudioDeviceDestroyIOProcID(aggregate, proc);
    if (aggregate) AudioHardwareDestroyAggregateDevice(aggregate);
    AudioHardwareDestroyProcessTap(tap);
    return result;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        setvbuf(stdout, NULL, _IOLBF, 0);
        signal(SIGPIPE, SIG_IGN);
        if (argc == 2 && !strcmp(argv[1], "--devices")) {
            NSMutableArray *outputs = [NSMutableArray array];
            findOutput(nil, outputs);
            NSData *json = [NSJSONSerialization dataWithJSONObject:outputs options:0 error:NULL];
            printf("%.*s\n", (int)json.length, (const char *)json.bytes);
            return 0;
        }
        if (argc == 1) return run(@"built-in", NO);
        if (!strcmp(argv[1], "--probe") && argc <= 3) return run(argc == 3 ? @(argv[2]) : @"built-in", YES);
        if (argc == 3 && !strcmp(argv[1], "--device")) return run(@(argv[2]), NO);
        return 1;
    }
}
