import SwiftUI
import WebKit

/// Full-screen WKWebView pointed at Instagram's chronological "Following" feed,
/// with inject.js hiding Reels / Explore / suggested posts / ads.
struct FeedView: UIViewRepresentable {
    static let home = URL(string: "https://www.instagram.com/?variant=following")!

    /// Hosts the web view may navigate to in-app. Anything else opens in a Safari sheet.
    static let allowedHostSuffixes = ["instagram.com", "facebook.com", "fbcdn.net", "cdninstagram.com", "meta.com"]

    /// Colours at the page's top and bottom edges, for the bars behind the
    /// status bar and home indicator (nil = keep the default).
    var onBarColors: (UIColor?, UIColor?) -> Void = { _, _ in }

    func makeCoordinator() -> Coordinator { Coordinator(onBarColors: onBarColors) }

    func makeUIView(context: Context) -> FeedContainerView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // persists your login between launches
        config.allowsInlineMediaPlayback = true
        // Present as mobile Safari so Instagram serves its normal mobile site.
        config.applicationNameForUserAgent = "Version/26.0 Mobile/15E148 Safari/604.1"

        if let url = DebugBridge.injectOverride ?? Bundle.main.url(forResource: "inject", withExtension: "js"),
           let source = try? String(contentsOf: url, encoding: .utf8) {
            config.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        }
        for name in ["ffBars", "ffNav", "ffHaptic", "ffLoaded", "ffNativeBars", "ffNativeHeader", "ffMenu", "ffPress"] {
            config.userContentController.add(context.coordinator, name: name)
        }

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.removeKeyboardAccessoryBar()
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        // Swiping back is ours, except in stories (see ScreenTransitions).
        webView.isInspectable = true // debug from Safari on your Mac: Develop > iPhone > Following
        // App, not website: no link-preview popups on long press, and no
        // white flash behind the page while it loads (in dark mode too).
        webView.allowsLinkPreview = false
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground

        let refresh = UIRefreshControl()
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.pullToRefresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        let container = FeedContainerView(webView: webView)
        context.coordinator.webView = webView
        context.coordinator.transitions = ScreenTransitions(container: container)
        context.coordinator.container = container
        context.coordinator.nativeBars = NativeBars(container: container)
        context.coordinator.nativeHeader = NativeHeader(webView: webView)
        context.coordinator.nativePress = NativePress(webView: webView)
        let cover = LoadingCover(container: container)
        context.coordinator.loadingCover = cover
        cover.show()
        DebugBridge.start(webView)
        webView.load(URLRequest(url: Self.home))
        return container
    }

    func updateUIView(_ uiView: FeedContainerView, context: Context) {}

    static func isAllowed(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased() else { return false }
        return allowedHostSuffixes.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    /// Instagram wraps links to other sites in its own address, like
    /// l.instagram.com/?u=<the real one>&e=…. Returns the real one.
    static func unwrapped(_ url: URL) -> URL {
        guard let host = url.host?.lowercased(),
              ["l.instagram.com", "lm.instagram.com", "l.facebook.com", "lm.facebook.com"].contains(host),
              let real = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "u" })?.value,
              let target = URL(string: real), ["http", "https"].contains(target.scheme?.lowercased()), target.host != nil
        else { return url }
        return target
    }

    /// Pages we never want to land on: the Reels tab, Explore sub-pages (tags, locations),
    /// and the algorithmic home feed. /explore/ and /explore/search/ stay reachable for
    /// search; inject.js hides their post grid.
    static func isBlocked(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), host.hasSuffix("instagram.com") else { return false }
        let path = url.path
        if path.hasPrefix("/reels") { return true }
        if path.hasPrefix("/explore") {
            let isSearch = path == "/explore" || path == "/explore/" || path.hasPrefix("/explore/search")
            return !isSearch
        }
        if path == "/" || path.isEmpty {
            return !(url.query ?? "").contains("variant=following")
        }
        return false
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        weak var webView: WKWebView?
        var transitions: ScreenTransitions?
        var loadingCover: LoadingCover?
        weak var container: FeedContainerView?
        var nativeBars: NativeBars?
        var nativeHeader: NativeHeader?
        var nativePress: NativePress?
        let onBarColors: (UIColor?, UIColor?) -> Void

        init(onBarColors: @escaping (UIColor?, UIColor?) -> Void) {
            self.onBarColors = onBarColors
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            switch message.name {
            case "ffBars": barColors(message)
            case "ffNav": navigation(message)
            case "ffHaptic": if let kind = message.body as? String { Haptics.play(kind) }
            case "ffLoaded": loadingCover?.hide()
            case "ffMenu":
                if let json = message.body as? String, let webView,
                   let menu = try? JSONDecoder().decode(NativeMenu.self, from: Data(json.utf8)) {
                    NativeMenus.show(menu, over: webView)
                }
            case "ffPress":
                nativePress?.target = (message.body as? String).flatMap {
                    try? JSONDecoder().decode(NativePressTarget.self, from: Data($0.utf8))
                }
            case "ffNativeHeader":
                if let json = message.body as? String,
                   let state = try? JSONDecoder().decode(NativeHeaderState.self, from: Data(json.utf8)) {
                    nativeHeader?.update(state)
                }
            case "ffNativeBars":
                if let json = message.body as? String,
                   let state = try? JSONDecoder().decode(NativeBarState.self, from: Data(json.utf8)) {
                    nativeBars?.update(state)
                    transitions?.backSwipe = state.backSwipe
                }
            default: break
            }
        }

        /// From inject.js: {"type": "start", "id": 3, "kind": "push", "bg": [r, g, b],
        /// "from": "home" or null, "to": "profile" or null}, then {"type": "ready", "id": 3}.
        private func navigation(_ message: WKScriptMessage) {
            guard let json = message.body as? String,
                  let dict = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
                  let id = dict["id"] as? Int else { return }
            if dict["type"] as? String == "ready" { transitions?.ready(id: id); return }
            guard let kind = (dict["kind"] as? String).flatMap(ScreenTransitions.Kind.init(rawValue:)) else { return }
            var background = UIColor.systemBackground
            if let rgb = dict["bg"] as? [Double], rgb.count == 3 {
                background = UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
            }
            transitions?.start(id: id, kind: kind, background: background, from: dict["from"] as? String, to: dict["to"] as? String)
        }

        /// From inject.js: {"top": [r, g, b] or null, "bottom": [r, g, b] or null}.
        private func barColors(_ message: WKScriptMessage) {
            guard let json = message.body as? String,
                  let dict = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return }
            func color(_ key: String) -> UIColor? {
                guard let rgb = dict[key] as? [Double], rgb.count == 3 else { return nil }
                return UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
            }
            // Behind the home indicator, on screens that stop above it.
            container?.backgroundColor = color("bottom") ?? .systemBackground
            onBarColors(color("top"), color("bottom"))
        }

        /// On the feed, refresh it in place (like the app) rather than
        /// reloading the whole website; elsewhere, reload behind the cover.
        @objc func pullToRefresh(_ sender: UIRefreshControl) {
            guard let webView else { return sender.endRefreshing() }
            Haptics.play("light")
            webView.callAsyncJavaScript("return window.__ffRefresh ? await window.__ffRefresh() : false",
                                        arguments: [:], in: nil, in: .page) { [weak self] result in
                if case .success(let value) = result, (value as? Bool) == true {
                    sender.endRefreshing()
                    return
                }
                sender.endRefreshing()
                self?.loadingCover?.show()
                webView.reload()
            }
        }

        func webView(_ webView: WKWebView,
                     decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, action.targetFrame?.isMainFrame ?? true else {
                return decisionHandler(.allow)
            }

            switch url.scheme?.lowercased() {
            case "http", "https":
                break
            case "about", "blob", "data":
                return decisionHandler(.allow)
            default:
                // instagram://, itms-apps:// etc. — "open in app" nags. Drop them.
                return decisionHandler(.cancel)
            }

            // A wrapped link: on to where it leads, in Safari or here.
            let target = FeedView.unwrapped(url)
            if target != url {
                decisionHandler(.cancel)
                follow(target, in: webView)
                return
            }

            if FeedView.isBlocked(url) {
                decisionHandler(.cancel)
                webView.load(URLRequest(url: FeedView.home))
                return
            }

            if !FeedView.isAllowed(url) {
                UIApplication.shared.open(url)
                return decisionHandler(.cancel)
            }

            decisionHandler(.allow)
        }

        // Links with target="_blank": keep Instagram in-app, everything else opens in Safari.
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                follow(FeedView.unwrapped(url), in: webView)
            }
            return nil
        }

        /// Instagram's own pages open here. Other sites open in Safari, or in
        /// their own app if you have it (YouTube, Maps…).
        private func follow(_ url: URL, in webView: WKWebView) {
            if FeedView.isAllowed(url) {
                webView.load(URLRequest(url: url))
            } else if ["http", "https"].contains(url.scheme?.lowercased()) {
                UIApplication.shared.open(url)
            }
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            NativeMenus.alert(message, cancellable: false, over: webView) { _ in completionHandler() }
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            NativeMenus.alert(message, cancellable: true, over: webView, completion: completionHandler)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            loadingCover?.show()
            webView.reload()
        }
    }
}

/// Development aid, Simulator only, and only when launched with the
/// FF_BRIDGE_DIR environment variable: runs `<dir>/cmd.js` in the page
/// (as an async function body) and writes the result to `<dir>/out.txt`.
/// `<dir>/inject.js`, if present, replaces the bundled script so changes can
/// be tried with a reload instead of a rebuild. Compiled out of device builds.
enum DebugBridge {
    #if targetEnvironment(simulator)
    static let dir: URL? = ProcessInfo.processInfo.environment["FF_BRIDGE_DIR"].map { URL(fileURLWithPath: $0) }

    static var injectOverride: URL? {
        guard let file = dir?.appendingPathComponent("inject.js"),
              FileManager.default.fileExists(atPath: file.path) else { return nil }
        return file
    }

    static func start(_ webView: WKWebView) {
        guard let dir else { return }
        // FF_SLOW_ANIM=0.1 plays native animations at a tenth of the speed.
        if let speed = ProcessInfo.processInfo.environment["FF_SLOW_ANIM"].flatMap(Float.init) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { webView.window?.layer.speed = speed }
        }
        let cmd = dir.appendingPathComponent("cmd.js")
        let out = dir.appendingPathComponent("out.txt")
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak webView] _ in
            guard let webView, let src = try? String(contentsOf: cmd, encoding: .utf8) else { return }
            try? FileManager.default.removeItem(at: cmd)
            webView.callAsyncJavaScript(src, arguments: [:], in: nil, in: .page) { result in
                let text: String
                switch result {
                case .success(let value):
                    if JSONSerialization.isValidJSONObject(value),
                       let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted]) {
                        text = String(decoding: data, as: UTF8.self)
                    } else {
                        text = String(describing: value)
                    }
                case .failure(let error):
                    text = "ERROR: \(error)"
                }
                try? text.write(to: out, atomically: true, encoding: .utf8)
            }
        }
    }
    #else
    static let injectOverride: URL? = nil
    static func start(_ webView: WKWebView) {}
    #endif
}
