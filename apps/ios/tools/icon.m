// Produce the 2x resource from the Web app's 180 px Apple touch icon.
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 2;
        NSURL *source = [NSURL fileURLWithPath:@(argv[1])];
        NSURL *target = [NSURL fileURLWithPath:@(argv[2])];
        CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)source, NULL);
        if (!src) return 1;
        NSDictionary *options = @{
            (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
            (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @120
        };
        CGImageRef icon = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)options);
        CFRelease(src);
        if (!icon || CGImageGetWidth(icon) != 120 || CGImageGetHeight(icon) != 120) return 1;
        CGImageDestinationRef dst = CGImageDestinationCreateWithURL((__bridge CFURLRef)target,
            CFSTR("public.png"), 1, NULL);
        if (!dst) return 1;
        CGImageDestinationAddImage(dst, icon, NULL);
        BOOL ok = CGImageDestinationFinalize(dst);
        CFRelease(dst);
        CGImageRelease(icon);
        return ok ? 0 : 1;
    }
}
