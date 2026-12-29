import SafariServices
import UIKit
import WebKit

/// Apple's menus and alerts, for the ones the page would draw itself.
struct NativeMenu: Decodable {
    struct Item: Decodable {
        let id: String
        let title: String
        /// Report, Delete…: shown in red.
        let danger: Bool?
        /// In an alert: the choice that backs out.
        let cancel: Bool?
        /// Shown, but can't be picked (the account you're on).
        let disabled: Bool?
    }
    let items: [Item]
    let title, message: String?
    /// An alert in the middle, instead of a menu at the button.
    let alert: Bool?
    /// The point on the page's visible part that the menu belongs to.
    let x, y: CGFloat
}

enum NativeMenus {
    /// Shows a menu at a button on the page; inject.js gets the choice.
    static func show(_ menu: NativeMenu, over webView: WKWebView, triesLeft: Int = 4) {
        func cancelled(shown: Bool) {
            webView.callAsyncJavaScript("window.__ffMenuCancel(shown)", arguments: ["shown": shown], in: nil, in: .page)
        }
        guard let presenter = presenter(for: webView) else {
            // Often the last menu is still on its way out.
            guard triesLeft > 0 else { return cancelled(shown: false) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { show(menu, over: webView, triesLeft: triesLeft - 1) }
            return
        }
        let isAlert = menu.alert == true
        let sheet = UIAlertController(title: menu.title, message: menu.message, preferredStyle: isAlert ? .alert : .actionSheet)
        for item in menu.items {
            let style: UIAlertAction.Style = item.cancel == true ? .cancel : item.danger == true ? .destructive : .default
            let action = UIAlertAction(title: item.title, style: style) { _ in
                webView.callAsyncJavaScript("window.__ffMenuPick(id)", arguments: ["id": item.id], in: nil, in: .page)
            }
            action.isEnabled = item.disabled != true
            sheet.addAction(action)
        }
        if !isAlert { sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancelled(shown: true) }) }
        sheet.popoverPresentationController?.sourceView = webView
        sheet.popoverPresentationController?.sourceRect = CGRect(x: menu.x - 1, y: menu.y - 1, width: 2, height: 2)
        presenter.present(sheet, animated: true)
    }

    /// The page's alert() and confirm(). `completion` is always called, as
    /// WebKit requires, even if there's nowhere to show it.
    static func alert(_ message: String, cancellable: Bool, over webView: WKWebView, completion: @escaping (Bool) -> Void) {
        guard let presenter = presenter(for: webView) else { return completion(false) }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        if cancellable { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(false) }) }
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completion(true) })
        presenter.present(alert, animated: true)
    }

    /// A link that leaves Instagram: its own app if you have one for it (YouTube,
    /// Maps…), otherwise Apple's in-app Safari.
    static func open(_ url: URL, over webView: WKWebView) {
        guard ["http", "https"].contains(url.scheme?.lowercased()) else { return }
        UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { opened in
            if opened { return }
            guard let presenter = presenter(for: webView) else { return UIApplication.shared.open(url) }
            presenter.present(SFSafariViewController(url: url), animated: true)
        }
    }

    /// The front-most screen, unless it's already busy with a menu or alert.
    private static func presenter(for view: UIView) -> UIViewController? {
        var top = view.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top is UIAlertController || top?.isBeingDismissed == true ? nil : top
    }
}
