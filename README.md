# Following

![Following](docs/screenshots/banner.png)

An iOS app that shows Instagram the way it used to be: just the people you follow, in order.

- **Chronological Following feed.** No Reels, no Explore, no suggested posts, no ads.
- **Friends tab.** Posts from people who follow you back, pulled out of the noise.
- **Feels like an app.** Native screen transitions, haptics and gestures on top of the web.
- **Dark mode** that follows your system appearance, right down to the status bar.

## How it works

The app is a `WKWebView` pointed at `instagram.com/?variant=following`. Nearly all of
the behaviour lives in [`FollowingFeed/inject.js`](FollowingFeed/inject.js), which is
injected at document start. Instagram obfuscates its class names, so the script keys
off stable things: link hrefs, URL paths and short visible labels. The Swift side
(`FeedView.swift`, `ScreenTransitions.swift`) adds native transitions and haptics.

You sign in with your own Instagram account inside the web view; nothing is sent
anywhere else.

## Building

Requirements: Xcode 15+, iOS 17+, [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
cp Local.xcconfig.example Local.xcconfig   # set DEVELOPMENT_TEAM to your Team ID
xcodegen generate                          # after adding Swift files
open FollowingFeed.xcodeproj
```

You'll likely want to change `bundleIdPrefix` / `PRODUCT_BUNDLE_IDENTIFIER` in
`project.yml` to your own.

## Disclaimer

Not affiliated with or endorsed by Instagram or Meta. Instagram changes its web app
often, so things can break.
