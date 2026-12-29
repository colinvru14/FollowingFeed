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
    }
    let items: [Item]
    /// The point on the page's visible part that the menu belongs to.
    let x, y: CGFloat
}

enum NativeMenus {
    /// Shows a menu at a button on the page; inject.js gets the choice.
    static func show(_ menu: NativeMenu, over webView: WKWebView) {
        func cancelled(shown: Bool) {
            webView.callAsyncJavaScript("window.__ffMenuCancel(shown)", arguments: ["shown": shown], in: nil, in: .page)
        }
        guard let presenter = presenter(for: webView) else { return cancelled(shown: false) }
        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        for item in menu.items {
            sheet.addAction(UIAlertAction(title: item.title, style: item.danger == true ? .destructive : .default) { _ in
                webView.callAsyncJavaScript("window.__ffMenuPick(id)", arguments: ["id": item.id], in: nil, in: .page)
            })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancelled(shown: true) })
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
