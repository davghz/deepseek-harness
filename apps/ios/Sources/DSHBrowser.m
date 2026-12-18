#import "DSHBrowser.h"

DSHBrowserRoute DSHBrowserDestination(NSURL *url, BOOL popup) {
    if (![url.scheme.lowercaseString isEqualToString:@"https"] || !url.host.length ||
        url.user || url.password) return DSHBrowserReject;
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (popup && [parts.percentEncodedHost.lowercaseString isEqualToString:@"platform.deepseek.com"] &&
        (!parts.port || [parts.port isEqualToNumber:@443]) &&
        [parts.percentEncodedPath isEqualToString:@"/dsh/authorize"]) {
        return DSHBrowserAuthorize;
    }
    return DSHBrowserConfirm;
}
