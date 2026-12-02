// FLOPPY FRAG for iPad / iPhone (iOS 12 and later): a native shell around the game.
// The whole game (index.html, about 250 KB) is inside the app bundle, so bots, training, the tutorial
// and both editors work with no network; online play connects to the public server over WSS.
// Built without an Xcode project: see .github/workflows/ios.yml.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

@interface GameController : UIViewController <WKNavigationDelegate, WKUIDelegate>
@property (nonatomic, strong) WKWebView *web;
@end

@implementation GameController

- (void)loadView {
  WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
  cfg.allowsInlineMediaPlayback = YES;
  cfg.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;   // sound without a "tap to unmute"
  // No text selection, call-outs or magnifier loupe while playing with two thumbs.
  NSString *css = @"var s=document.createElement('style');s.textContent='*{-webkit-touch-callout:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}input,textarea{-webkit-user-select:text}';document.documentElement.appendChild(s);";
  [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:css injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES]];

  self.web = [[WKWebView alloc] initWithFrame:UIScreen.mainScreen.bounds configuration:cfg];
  self.web.navigationDelegate = self;
  self.web.UIDelegate = self;
  self.web.opaque = NO;
  self.web.backgroundColor = [UIColor colorWithRed:0.106 green:0.122 blue:0.231 alpha:1];
  self.web.allowsLinkPreview = NO;
  self.web.allowsBackForwardNavigationGestures = NO;
  UIScrollView *sv = self.web.scrollView;
  sv.scrollEnabled = NO;
  sv.bounces = NO;
  sv.delaysContentTouches = NO;                      // touches reach the game immediately
  sv.minimumZoomScale = sv.maximumZoomScale = 1;
  sv.pinchGestureRecognizer.enabled = NO;
  sv.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;   // the page handles safe areas itself
  self.view = self.web;
}

- (void)viewDidLoad {
  [super viewDidLoad];
  [self loadGame];
}

- (void)loadGame {
  NSURL *page = [NSBundle.mainBundle URLForResource:@"index" withExtension:@"html"];
  [self.web loadFileURL:page allowingReadAccessToURL:page.URLByDeletingLastPathComponent];
}

- (BOOL)prefersStatusBarHidden { return YES; }
- (BOOL)prefersHomeIndicatorAutoHidden { return YES; }
- (UIRectEdge)preferredScreenEdgesDeferringSystemGestures { return UIRectEdgeAll; }
- (UIInterfaceOrientationMask)supportedInterfaceOrientations { return UIInterfaceOrientationMaskLandscape; }

// The web process can be killed when memory is short: start the page again instead of showing a blank view.
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView { [self loadGame]; }

// Only the bundled page lives in this view; real web links open in Safari.
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))done {
  NSURL *u = action.request.URL;
  if (u.isFileURL || [u.scheme isEqualToString:@"about"] || [u.scheme isEqualToString:@"blob"] || [u.scheme isEqualToString:@"data"]) { done(WKNavigationActionPolicyAllow); return; }
  if ([u.scheme hasPrefix:@"http"]) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
  done(WKNavigationActionPolicyCancel);
}

// alert(), confirm() and prompt() from the page (the editors use them) need native dialogs in a WKWebView.
- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:message preferredStyle:UIAlertControllerStyleAlert];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(); }]];
  [self presentViewController:a animated:YES completion:nil];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:message preferredStyle:UIAlertControllerStyleAlert];
  [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:^(UIAlertAction *x) { done(NO); }]];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(YES); }]];
  [self presentViewController:a animated:YES completion:nil];
}

- (void)webView:(WKWebView *)webView runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt defaultText:(NSString *)text initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSString *))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:prompt preferredStyle:UIAlertControllerStyleAlert];
  [a addTextFieldWithConfigurationHandler:^(UITextField *f) { f.text = text; }];
  [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:^(UIAlertAction *x) { done(nil); }]];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(a.textFields.firstObject.text); }]];
  [self presentViewController:a animated:YES completion:nil];
}

@end

@interface AppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation AppDelegate
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
  app.idleTimerDisabled = YES;                       // the screen must not dim during a match
  self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  self.window.rootViewController = [GameController new];
  [self.window makeKeyAndVisible];
  return YES;
}
@end

int main(int argc, char *argv[]) {
  @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(AppDelegate.class)); }
}
