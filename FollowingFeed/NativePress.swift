import UIKit
import WebKit

/// Apple's long-press preview and menu on a post. inject.js reports what's
/// under your finger the moment you touch it, so it's known by the time the
/// press counts as a long one.
struct NativePressTarget: Decodable {
    struct Item: Decodable {
        let title: String
        let symbol: String
    }
    /// The photo or video, on screen.
    let x, y, width, height: CGFloat
    let radius: CGFloat
    let items: [Item]
    var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

final class NativePress: NSObject, UIContextMenuInteractionDelegate {
    /// What's being touched, if it has a menu.
    var target: NativePressTarget?
    private let webView: WKWebView
    private var lifted: UITargetedPreview?

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        webView.addInteraction(UIContextMenuInteraction(delegate: self))
    }

    private func run(_ script: String, _ arguments: [String: Any] = [:]) {
        webView.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
    }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction,
                                configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let target, target.rect.contains(location) else { return nil }
        let visible = target.rect.intersection(webView.bounds)
        guard visible.width > 40, visible.height > 40,
              let picture = webView.resizableSnapshotView(from: visible, afterScreenUpdates: false, withCapInsets: .zero) else { return nil }
        let shape = UIPreviewParameters()
        shape.backgroundColor = .clear
        shape.visiblePath = UIBezierPath(roundedRect: CGRect(origin: .zero, size: visible.size), cornerRadius: target.radius)
        lifted = UITargetedPreview(view: picture, parameters: shape,
                                   target: UIPreviewTarget(container: webView, center: CGPoint(x: visible.midX, y: visible.midY)))
        // Letting go mustn't also count as a tap on the post.
        run("window.__ffPressBegan()")
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            UIMenu(children: target.items.enumerated().map { index, item in
                UIAction(title: item.title, image: UIImage(systemName: item.symbol)) { _ in
                    self?.run("window.__ffPressPick(index)", ["index": index])
                }
            })
        }
    }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                highlightPreviewForItemWithIdentifier identifier: NSCopying) -> UITargetedPreview? { lifted }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                dismissalPreviewForItemWithIdentifier identifier: NSCopying) -> UITargetedPreview? { lifted }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
                                animator: UIContextMenuInteractionAnimating?) {
        run("window.__ffPressEnded()")
        animator?.addCompletion { [weak self] in self?.lifted = nil }
    }
}
