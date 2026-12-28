#import <Foundation/Foundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>

static bool getValue(AudioObjectID device, AudioObjectPropertySelector key,
                     AudioObjectPropertyScope scope, UInt32 bytes, void *data) {
    AudioObjectPropertyAddress address = { key, scope, kAudioObjectPropertyElementMain };
    return AudioObjectGetPropertyData(device, &address, 0, NULL, &bytes, data) == noErr;
}

static UInt32 number(AudioObjectID device, AudioObjectPropertySelector key) {
    UInt32 value = 0;
    getValue(device, key, kAudioObjectPropertyScopeGlobal, sizeof(value), &value);
    return value;
}

static NSString *deviceName(AudioDeviceID device) {
    CFStringRef name = NULL;
    getValue(device, kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal, sizeof(name), &name);
    return CFBridgingRelease(name);
}

static UInt32 channelCount(AudioDeviceID device, AudioObjectPropertyScope scope) {
    AudioObjectPropertyAddress key = { kAudioDevicePropertyStreamConfiguration, scope, 0 };
    UInt32 size = 0, count = 0;
    if (AudioObjectGetPropertyDataSize(device, &key, 0, NULL, &size) != noErr || !size) return 0;
    NSMutableData *data = [NSMutableData dataWithLength:size];
    AudioBufferList *list = data.mutableBytes;
    if (AudioObjectGetPropertyData(device, &key, 0, NULL, &size, list) != noErr) return 0;
    for (UInt32 i = 0; i < list->mNumberBuffers; i++) count += list->mBuffers[i].mNumberChannels;
    return count;
}

static bool realInput(UInt32 transport) {
    switch (transport) {
        case kAudioDeviceTransportTypeUSB:
        case kAudioDeviceTransportTypeBuiltIn:
        case kAudioDeviceTransportTypeBluetooth:
        case kAudioDeviceTransportTypeBluetoothLE:
        case kAudioDeviceTransportTypeFireWire:
        case kAudioDeviceTransportTypeThunderbolt: return true;
        default: return false;
    }
}

static bool safeOutput(void) {
    AudioDeviceID device = number(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice);
    UInt32 kind = device ? number(device, kAudioDevicePropertyTransportType) : 0;
    return kind && kind != kAudioDeviceTransportTypeVirtual && kind != kAudioDeviceTransportTypeAggregate;
}

// 输出必须是有对应输入端的 BlackHole，输入只列真实硬件。始终绑定设备实例，不跟随系统默认设备。
static NSDictionary *describe(AudioDeviceID id, BOOL input) {
    if (!id || !number(id, kAudioDevicePropertyDeviceIsAlive)) return nil;
    Float64 rate = 0;
    if (!getValue(id, kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal, sizeof(rate), &rate)
        || !isfinite(rate) || rate < 8000 || rate > 192000 || floor(rate) != rate) return nil;
    UInt32 kind = number(id, kAudioDevicePropertyTransportType);
    NSString *name = deviceName(id);
    if (!name.length) return nil;
    UInt32 channels = channelCount(id, input ? kAudioDevicePropertyScopeInput : kAudioDevicePropertyScopeOutput);
    if (input) {
        if (!realInput(kind) || channels < 1 || channels > 2) return nil;
        NSString *normalized = [[name.lowercaseString componentsSeparatedByCharactersInSet:
            [NSCharacterSet characterSetWithCharactersInString:@" -_"]] componentsJoinedByString:@""];
        for (NSString *word in @[@"blackhole", @"virtual", @"loopback", @"monitor", @"soundflower",
                                @"aggregate", @"stereomix", @"回送", @"回环", @"虚拟", @"监听", @"聚合"])
            if ([normalized containsString:word]) return nil;
    } else if (kind != kAudioDeviceTransportTypeVirtual || ![name isEqualToString:@"BlackHole 2ch"] ||
               channels != 2 || channelCount(id, kAudioDevicePropertyScopeInput) != 2) return nil;
    return @{@"id": @(id), @"name": name, @"rate": @((UInt32)rate), @"channels": @(channels)};
}

static NSDictionary *devices(void) {
    AudioObjectPropertyAddress key = { kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal, 0 };
    UInt32 bytes = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &key, 0, NULL, &bytes) != noErr) return nil;
    NSMutableData *data = [NSMutableData dataWithLength:bytes];
    AudioDeviceID *ids = data.mutableBytes;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &key, 0, NULL, &bytes, ids) != noErr) return nil;
    NSMutableArray *inputs = [NSMutableArray array], *outputs = [NSMutableArray array];
    for (UInt32 i = 0; i < bytes / sizeof(*ids); i++) {
        NSDictionary *input = describe(ids[i], YES), *output = describe(ids[i], NO);
        if (input) [inputs addObject:input];
        if (output) [outputs addObject:output];
    }
    return @{@"inputs": inputs, @"outputs": outputs, @"safe": @(safeOutput())};
}

static bool boundTo(AudioUnit unit, AudioDeviceID id) {
    AudioDeviceID actual = 0;
    UInt32 size = sizeof(actual);
    return AudioUnitGetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global,
                                0, &actual, &size) == noErr && actual == id;
}

static void closeUnit(AudioUnit *unit) {
    if (!*unit) return;
    AudioOutputUnitStop(*unit);
    AudioUnitUninitialize(*unit);
    AudioComponentInstanceDispose(*unit);
    *unit = NULL;
}

// 每个 AUHAL 只打开一个方向。设备、PCM 格式和回调全部绑定成功后才允许启动。
static AudioUnit makeUnit(NSDictionary *device, bool input, AURenderCallback callback, void *ref) {
    AudioComponentDescription desc = { kAudioUnitType_Output, kAudioUnitSubType_HALOutput,
                                      kAudioUnitManufacturer_Apple, 0, 0 };
    AudioComponent component = AudioComponentFindNext(NULL, &desc);
    AudioUnit unit = NULL;
    if (!component || AudioComponentInstanceNew(component, &unit)) return NULL;
    UInt32 on = 1, off = 0, id = [device[@"id"] unsignedIntValue], n = [device[@"channels"] unsignedIntValue];
    AudioStreamBasicDescription pcm = {
        .mSampleRate = [device[@"rate"] doubleValue], .mFormatID = kAudioFormatLinearPCM,
        .mFormatFlags = kAudioFormatFlagsNativeFloatPacked, .mBytesPerPacket = 4 * n,
        .mFramesPerPacket = 1, .mBytesPerFrame = 4 * n, .mChannelsPerFrame = n, .mBitsPerChannel = 32,
    };
    AURenderCallbackStruct cb = { callback, ref };
    if (AudioUnitSetProperty(unit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input,
                             1, input ? &on : &off, sizeof(on)) ||
        AudioUnitSetProperty(unit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output,
                             0, input ? &off : &on, sizeof(on)) ||
        AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &id, sizeof(id)) ||
        AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, input ? kAudioUnitScope_Output : kAudioUnitScope_Input,
                             input ? 1 : 0, &pcm, sizeof(pcm)) ||
        AudioUnitSetProperty(unit, input ? kAudioOutputUnitProperty_SetInputCallback : kAudioUnitProperty_SetRenderCallback,
                             input ? kAudioUnitScope_Global : kAudioUnitScope_Input, 0, &cb, sizeof(cb)) ||
        AudioUnitInitialize(unit) || !boundTo(unit, id)) closeUnit(&unit);
    return unit;
}
