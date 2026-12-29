import UIKit
import WebKit

/// Holds the web view, plus the native layers drawn over it during screen
/// transitions and while the first page loads.
final class FeedContainerView: UIView {
    let webView: WKWebView

    /// Apple's tab bar (see NativeBars), always in front of everything else.
    var tabBar: UITabBar? {
        didSet {
            oldValue?.removeFromSuperview()
            if let tabBar { addSubview(tabBar) }
        }
    }

    /// Screens with the tab bar run to the bottom edge of the display, behind
    /// it. The others (chats, stories) stop above the home indicator.
    var pageHasTabBar = false {
        didSet { if pageHasTabBar != oldValue { setNeedsLayout() } }
    }

    init(webView: WKWebView) {
        self.webView = webView
        super.init(frame: .zero)
        clipsToBounds = true
        backgroundColor = .systemBackground
        addSubview(webView)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        var page = bounds
        if !pageHasTabBar { page.size.height -= safeAreaInsets.bottom }
        if webView.frame != page { webView.frame = page }
        if let tabBar {
            let height = tabBar.sizeThatFits(bounds.size).height
            let full = max(height, 49 + safeAreaInsets.bottom)
            tabBar.frame = CGRect(x: 0, y: bounds.height - full, width: bounds.width, height: full)
        }
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    override func didAddSubview(_ subview: UIView) {
        super.didAddSubview(subview)
        if let tabBar, subview !== tabBar { bringSubviewToFront(tabBar) }
    }

    required init?(coder: NSCoder) { fatalError("not used") }
}

/// App-style screen changes for a single-page website.
///
/// Instagram's web app changes its URL as soon as you tap, then keeps the old
/// page on screen until the new one has loaded (0.1–0.8 s), and swaps it in
/// with no animation. inject.js reports each change the moment it starts and
/// again once the new page is drawn. In between, a native transition plays:
///
/// - push (opening a profile, post…): a blank page in the page's colour slides
///   in from the right over a snapshot of the old one, like a navigation
///   controller, and the real page fades in on it once it's ready.
/// - pop (Back): the current page slides off to the right, revealing a
///   snapshot of the page underneath (kept from when you left it, and
///   Instagram restores its scroll position, so they match).
/// - tab (bottom bar): no slide; a quick crossfade.
/// - swipe: iOS's own edge swipe already animated it: just drop the snapshot.
///
/// The bottom tab bar stays still through all of it, like a tab bar controller.
final class ScreenTransitions {
    enum Kind: String { case push, pop, tab, swipe }

    private weak var container: FeedContainerView?
    private var overlays: [UIView] = []
    private var currentID = -1
    private var animating = false
    private var isReady = false
    private var revealing = false
    private var timeout: DispatchWorkItem?
    /// Snapshots of the pages below the current one, for pop transitions.
    private var backStack: [UIView] = []
    private let maxBackStack = 10

    // Durations close to UINavigationController's.
    private let slideDuration: TimeInterval = 0.42
    private let fadeDuration: TimeInterval = 0.18

    init(container: FeedContainerView) {
        self.container = container
    }

    func start(id: Int, kind: Kind, background: UIColor, navRect: CGRect?) {
        finishNow()
        guard let container else { return }
        let webView = container.webView

        switch kind {
        case .swipe:
            if !backStack.isEmpty { backStack.removeLast() }
            return
        case .tab:
            backStack.removeAll()
        case .push, .pop:
            break
        }

        guard let old = webView.snapshotView(afterScreenUpdates: false) else { return }
        old.frame = webView.frame
        currentID = id
        isReady = false
        revealing = false
        let width = container.bounds.width

        // The bottom tab bar, pinned on top so it doesn't move.
        var tabBar: UIView?
        if let navRect, navRect.height > 0,
           let bar = webView.resizableSnapshotView(from: navRect, afterScreenUpdates: false, withCapInsets: .zero) {
            bar.frame = navRect.offsetBy(dx: webView.frame.minX, dy: webView.frame.minY)
            tabBar = bar
        }

        switch kind {
        case .push:
            let page = placeholder(background: background, frame: webView.frame)
            let dim = dimView(over: old)
            container.addSubview(old)
            container.addSubview(page)
            addEdgeShadow(to: page)
            if let tabBar { container.addSubview(tabBar) }
            overlays = [old, page] + (tabBar.map { [$0] } ?? [])
            page.transform = CGAffineTransform(translationX: width, y: 0)
            animating = true
            slide {
                page.transform = .identity
                old.transform = CGAffineTransform(translationX: -width * 0.3, y: 0)
                dim.alpha = 0.12
            } completion: { [weak self] in
                guard let self else { return }
                // Keep the old page's snapshot for the way back.
                dim.removeFromSuperview()
                old.removeFromSuperview()
                old.transform = .identity
                self.backStack.append(old)
                if self.backStack.count > self.maxBackStack { self.backStack.removeFirst() }
                self.overlays.removeAll { $0 === old }
                self.animating = false
                if self.isReady { self.reveal() }
            }

        case .pop:
            let below = backStack.popLast() ?? placeholder(background: background, frame: webView.frame)
            below.frame = webView.frame
            let dim = dimView(over: below)
            dim.alpha = 0.12
            container.addSubview(below)
            container.addSubview(old)
            addEdgeShadow(to: old)
            if let tabBar { container.addSubview(tabBar) }
            overlays = [below, old] + (tabBar.map { [$0] } ?? [])
            below.transform = CGAffineTransform(translationX: -width * 0.3, y: 0)
            animating = true
            slide {
                old.transform = CGAffineTransform(translationX: width, y: 0)
                below.transform = .identity
                dim.alpha = 0
            } completion: { [weak self] in
                guard let self else { return }
                dim.removeFromSuperview()
                old.removeFromSuperview()
                self.overlays.removeAll { $0 === old }
                self.animating = false
                if self.isReady { self.reveal() }
            }

        case .tab:
            // Hold the old screen briefly; if the new one is slow, fade to a
            // blank page (with the tab bar) so the tap visibly did something.
            let page = placeholder(background: background, frame: webView.frame)
            page.alpha = 0
            container.addSubview(old)
            container.addSubview(page)
            if let tabBar { container.addSubview(tabBar) }
            overlays = [old, page] + (tabBar.map { [$0] } ?? [])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                guard let self, self.currentID == id, !self.isReady else { return }
                UIView.animate(withDuration: 0.15) { page.alpha = 1 }
            }

        case .swipe:
            break
        }

        // Never leave the screen covered.
        let work = DispatchWorkItem { [weak self] in self?.ready(id: id) }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: work)
    }

    /// The new page has drawn: fade the covers away (after the slide, if it's
    /// still running).
    func ready(id: Int) {
        guard id == currentID, !isReady else { return }
        isReady = true
        timeout?.cancel()
        if !animating { reveal() }
    }

    private func reveal() {
        guard !revealing else { return }
        revealing = true
        let views = overlays
        overlays = []
        UIView.animate(withDuration: fadeDuration, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            views.forEach { $0.alpha = 0 }
        } completion: { _ in
            views.forEach { $0.removeFromSuperview(); $0.alpha = 1 }
        }
    }

    /// A new transition started before the last one ended: end it at once.
    private func finishNow() {
        timeout?.cancel()
        for view in overlays {
            view.layer.removeAllAnimations()
            view.removeFromSuperview()
        }
        overlays = []
        animating = false
        currentID = -1
    }

    // MARK: - Pieces

    private func slide(_ animations: @escaping () -> Void, completion: @escaping () -> Void) {
        let animator = UIViewPropertyAnimator(duration: slideDuration, timingParameters: UISpringTimingParameters(dampingRatio: 1))
        animator.addAnimations(animations)
        animator.addCompletion { _ in completion() }
        animator.startAnimation()
    }

    private func placeholder(background: UIColor, frame: CGRect) -> UIView {
        let view = UIView(frame: frame)
        view.backgroundColor = background
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.center = CGPoint(x: frame.width / 2, y: frame.height / 2)
        spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        spinner.alpha = 0
        spinner.startAnimating()
        view.addSubview(spinner)
        // Only if loading takes a while; a flash of spinner looks worse.
        UIView.animate(withDuration: 0.2, delay: 0.6, options: []) { spinner.alpha = 1 }
        return view
    }

    private func dimView(over view: UIView) -> UIView {
        let dim = UIView(frame: view.bounds)
        dim.backgroundColor = .black
        dim.alpha = 0
        dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(dim)
        return dim
    }

    private func addEdgeShadow(to view: UIView) {
        view.layer.shadowColor = UIColor.black.cgColor
        view.layer.shadowOpacity = 0.18
        view.layer.shadowRadius = 10
        view.layer.shadowOffset = CGSize(width: -3, height: 0)
        view.layer.shadowPath = UIBezierPath(rect: view.bounds).cgPath
    }
}

/// Native cover shown from launch (and during a full reload) until the page
/// has real content, instead of a white page and a flash of the wrong feed.
final class LoadingCover {
    private weak var container: UIView?
    private var cover: UIView?

    init(container: UIView) { self.container = container }

    func show() {
        guard let container, cover == nil else { return }
        let view = UIView(frame: container.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = .systemBackground
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        spinner.alpha = 0
        spinner.startAnimating()
        view.addSubview(spinner)
        UIView.animate(withDuration: 0.3, delay: 1.0, options: []) { spinner.alpha = 1 }
        container.addSubview(view)
        cover = view
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak view] in
            if let view, self?.cover === view { self?.hide() }
        }
    }

    func hide() {
        guard let view = cover else { return }
        cover = nil
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut]) {
            view.alpha = 0
        } completion: { _ in view.removeFromSuperview() }
    }
}

enum Haptics {
    static func play(_ kind: String) {
        switch kind {
        case "selection": UISelectionFeedbackGenerator().selectionChanged()
        case "light": UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case "soft": UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        default: break
        }
    }
}
