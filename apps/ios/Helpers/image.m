// Decode only the first raster frame. The process accepts bytes on stdin and
// emits a single JSON line followed by optional encoded bytes on stdout.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>

static const NSUInteger maxBytes = 50 * 1024 * 1024;
static const NSUInteger maxPixels = 64000000;
static const NSUInteger maxDimension = 65535;

static NSData *readInput(void) {
    NSMutableData *data = [NSMutableData data];
    uint8_t bytes[65536];
    size_t size;
    while ((size = fread(bytes, 1, sizeof(bytes), stdin))) {
        if (size > maxBytes - data.length) return nil;
        [data appendBytes:bytes length:size];
    }
    return data.length && !ferror(stdin) ? data : nil;
}

static BOOL reply(NSDictionary *info, NSData *payload) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:info options:0 error:nil];
    if (!json || fwrite(json.bytes, 1, json.length, stdout) != json.length || putchar('\n') == EOF) return NO;
    return !payload || fwrite(payload.bytes, 1, payload.length, stdout) == payload.length;
}

// ImageIO can recover a partial image even with an incomplete final segment.
// Admission requires a complete container before the first frame is decoded.
static BOOL complete(NSString *format, NSData *data) {
    const uint8_t *bytes = data.bytes;
    if (data.length < 12) return NO;
    const uint8_t *end = bytes + data.length;
    if ([format isEqual:@"jpeg"]) return end[-2] == 0xff && end[-1] == 0xd9;
    if ([format isEqual:@"gif"]) return end[-1] == 0x3b;
    if ([format isEqual:@"png"]) return memcmp(end - 12, "\x00\x00\x00\x00IEND\xae\x42\x60\x82", 12) == 0;
    uint32_t length;
    memcpy(&length, bytes + 4, sizeof(length));
    return [format isEqual:@"webp"] && CFSwapInt32LittleToHost(length) == data.length - 8;
}

static NSDictionary *metadata(CGImageSourceRef source, NSData *data) {
    NSDictionary *types = @{@"public.png": @"png", @"public.jpeg": @"jpeg",
                            @"com.compuserve.gif": @"gif", @"org.webmproject.webp": @"webp"};
    NSString *type = (__bridge NSString *)CGImageSourceGetType(source);
    if (!type || !types[type] || !complete(types[type], data) || !CGImageSourceGetCount(source)) return nil;
    NSDictionary *props = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
    NSNumber *width = props[(__bridge id)kCGImagePropertyPixelWidth];
    NSNumber *height = props[(__bridge id)kCGImagePropertyPixelHeight];
    if (!width.unsignedIntegerValue || !height.unsignedIntegerValue) return nil;
    NSString *model = props[(__bridge id)kCGImagePropertyColorModel];
    NSNumber *depth = props[(__bridge id)kCGImagePropertyDepth];
    NSNumber *orientation = props[(__bridge id)kCGImagePropertyOrientation];
    NSMutableDictionary *info = [@{
        @"width": width, @"height": height, @"format": types[type], @"pages": @(CGImageSourceGetCount(source)),
        @"space": [model isEqual:(__bridge id)kCGImagePropertyColorModelRGB] ? @"srgb" : @"other",
        @"depth": depth.integerValue > 8 ? @"ushort" : @"uchar",
        @"hasAlpha": @([props[(__bridge id)kCGImagePropertyHasAlpha] boolValue])
    } mutableCopy];
    if (orientation) info[@"orientation"] = orientation;
    return info;
}

static BOOL encode(CGImageSourceRef source, size_t width, size_t height, BOOL png, int quality) {
    NSDictionary *options = @{
        (__bridge id)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (__bridge id)kCGImageSourceCreateThumbnailWithTransform: @YES,
        (__bridge id)kCGImageSourceThumbnailMaxPixelSize: @(MAX(width, height))
    };
    CGImageRef frame = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
    if (!frame) return NO;
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, 0, srgb,
        png ? kCGImageAlphaPremultipliedLast : kCGImageAlphaNoneSkipLast);
    CGColorSpaceRelease(srgb);
    if (!context) {
        CGImageRelease(frame);
        return NO;
    }
    CGContextSetBlendMode(context, kCGBlendModeCopy);
    CGContextSetInterpolationQuality(context, kCGInterpolationHigh);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), frame);
    CGImageRelease(frame);
    CGImageRef raster = CGBitmapContextCreateImage(context);
    CGContextRelease(context);
    if (!raster) return NO;
    NSMutableData *data = [NSMutableData data];
    CGImageDestinationRef destination = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data,
        png ? CFSTR("public.png") : CFSTR("public.jpeg"), 1, NULL);
    if (!destination) {
        CGImageRelease(raster);
        return NO;
    }
    NSDictionary *settings = png ? @{} : @{(__bridge id)kCGImageDestinationLossyCompressionQuality: @(quality / 100.0)};
    CGImageDestinationAddImage(destination, raster, (__bridge CFDictionaryRef)settings);
    BOOL ok = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    CGImageRelease(raster);
    return ok && data.length && data.length <= maxBytes && reply(@{@"width": @(width), @"height": @(height)}, data);
}

static BOOL process(CGImageSourceRef source, NSData *data, int argc, const char *argv[]) {
    NSDictionary *info = metadata(source, data);
    if (!info || CGImageSourceGetStatusAtIndex(source, 0) != kCGImageStatusComplete) return NO;
    if (!strcmp(argv[1], "info")) return reply(info, nil);
    size_t w = [info[@"width"] unsignedIntegerValue], h = [info[@"height"] unsignedIntegerValue];
    if (w > maxDimension || h > maxDimension || w * h > maxPixels) return NO;
    if (!strcmp(argv[1], "decode")) {
        NSDictionary *decode = @{(__bridge id)kCGImageSourceShouldCacheImmediately: @YES};
        CGImageRef image = CGImageSourceCreateImageAtIndex(source, 0, (__bridge CFDictionaryRef)decode);
        if (!image) return NO;
        CGImageRelease(image);
        return CGImageSourceGetStatusAtIndex(source, 0) == kCGImageStatusComplete && reply(@{}, nil);
    }
    BOOL png = !strcmp(argv[1], "png");
    if (argc != 5 || (!png && strcmp(argv[1], "jpeg"))) return NO;
    if ([info[@"orientation"] intValue] >= 5) {
        size_t temp = w;
        w = h;
        h = temp;
    }
    size_t boundW = strtoul(argv[2], NULL, 10), boundH = strtoul(argv[3], NULL, 10);
    int quality = atoi(argv[4]);
    if (boundW > maxDimension || boundH > maxDimension || quality < 1 || quality > 100) return NO;
    double scale = MIN(boundW ? MIN(1., (double)boundW / w) : 1., boundH ? MIN(1., (double)boundH / h) : 1.);
    return encode(source, MAX(1L, lround(w * scale)), MAX(1L, lround(h * scale)), png, quality);
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 2) return 1;
        NSData *data = readInput();
        if (!data) return 1;
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
        if (!source) return 1;
        BOOL ok = process(source, data, argc, argv);
        CFRelease(source);
        return ok && !fflush(stdout) ? 0 : 1;
    }
}
