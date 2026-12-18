#import <Foundation/Foundation.h>

typedef NS_ENUM(NSInteger, DSHBrowserRoute) {
    DSHBrowserReject,
    DSHBrowserConfirm,
    DSHBrowserAuthorize,
};

/// Only the account service's HTTPS authorization page can skip confirmation.
DSHBrowserRoute DSHBrowserDestination(NSURL *url, BOOL popup);
