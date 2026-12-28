#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <unistd.h>

// 仅供本机服务通过匿名管道使用。参数和诊断输出均不包含凭证。
int main(void) {
    @autoreleasepool {
        if (isatty(STDIN_FILENO) || isatty(STDOUT_FILENO)) return 1;
        NSData *bytes = [NSFileHandle.fileHandleWithStandardInput readDataToEndOfFile];
        if (!bytes.length || bytes.length > 4096) return 1;
        NSDictionary *request = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
        if (![request isKindOfClass:NSDictionary.class]) return 1;
        NSString *operation = request[@"operation"], *account = request[@"account"];
        if (![operation isKindOfClass:NSString.class] || ![account isKindOfClass:NSString.class] ||
            account.length != 64 || [account rangeOfCharacterFromSet:
                [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet].location != NSNotFound) return 1;
        NSMutableDictionary *query = [@{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: @"com.ok-live-studio.tts.tencent",
            (__bridge id)kSecAttrAccount: account,
            (__bridge id)kSecAttrSynchronizable: @NO,
        } mutableCopy];
        OSStatus status;
        if ([operation isEqual:@"add"]) {
            NSDictionary *keys = request[@"keys"];
            if (![keys isKindOfClass:NSDictionary.class] || keys.count != 2 ||
                ![keys[@"secretId"] isKindOfClass:NSString.class] || ![keys[@"secretKey"] isKindOfClass:NSString.class]) return 1;
            query[(__bridge id)kSecAttrLabel] = @"OK Live Studio · 腾讯云语音合成";
            query[(__bridge id)kSecValueData] = [NSJSONSerialization dataWithJSONObject:keys options:0 error:NULL];
            // 只允许新建。重复保存不会覆盖先前或另一页刚保存的密钥。
            status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
        } else if ([operation isEqual:@"remove"]) {
            status = SecItemDelete((__bridge CFDictionaryRef)query);
        } else if ([operation isEqual:@"has"] || [operation isEqual:@"read"]) {
            BOOL read = [operation isEqual:@"read"];
            query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
            query[(__bridge id)(read ? kSecReturnData : kSecReturnAttributes)] = @YES;
            CFTypeRef found = NULL;
            status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &found);
            id value = CFBridgingRelease(found);
            if (read && status == errSecSuccess) {
                if (![value isKindOfClass:NSData.class] || ![value length]) return 1;
                [NSFileHandle.fileHandleWithStandardOutput writeData:value];
                return 0;
            }
        } else return 1;
        if (status == errSecItemNotFound) puts("missing");
        else if (status == errSecDuplicateItem) puts("exists");
        else if (status == errSecSuccess) puts("ok");
        else return 1;
        return 0;
    }
}
