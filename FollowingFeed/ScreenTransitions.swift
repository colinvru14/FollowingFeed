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
        // (By bounds and centre: it may be mid-slide.)
        if webView.bounds.size != page.size { webView.bounds.size = page.size }
        let center = CGPoint(x: page.midX, y: page.midY)
        if webView.center != center { webView.center = center }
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
/// - push (opening a profile, post…): the web view itself slides in from the
///   right over a picture of the old page, like a navigation controller. It's
///   blank until the new page is ready, which then fades in, mid-slide or not.
/// - pop (Back): the current page slides off to the right, revealing a
///   picture of the page underneath (kept from when you left it, and the page
///   goes back to the same scroll position, so they match).
/// - swipe: the same, following your finger from the left edge. We do this
///   ourselves: WebKit's own gesture only moves the web page, and Apple's
///   title and buttons on top of it would stay behind.
/// - tab (bottom bar): the other tab as you last saw it, at once, until the
///   real one is ready.
///
/// Apple's tab bar is above all of this and stays still.
final class ScreenTransitions: NSObject, UIGestureRecognizerDelegate {
    enum Kind: String { case push, pop, tab, swipe }

    /// Who handles a swipe from the left edge on this screen.
    enum BackSwipe: String, Decodable {
        /// A screen you can go back from.
        case own
        /// Stories: WebKit's gesture, as they have their own presentation.
        case web
        /// A tab's first screen: nothing to go back to.
        case none
    }
    var backSwipe = BackSwipe.none {
        didSet {
            guard backSwipe != oldValue else { return }
            edgePan.isEnabled = backSwipe == .own
            container?.webView.allowsBackForwardNavigationGestures = backSwipe == .web
        }
    }

    private weak var container: FeedContainerView?
    /// Views drawn over the web view, to fade away once the page is ready.
    private var covers: [UIView] = []
    /// Everything else to clear when a transition ends.
    private var extras: [UIView] = []
    private var animator: UIViewPropertyAnimator?
    private var currentID = -1
    private var isReady = false
    private var timeout: DispatchWorkItem?
    /// Pictures of the pages below the current one, for going back.
    private var backStack: [UIView] = []
    private let maxBackStack = 10
    /// Each tab's first screen, as last seen.
    private var tabPictures: [String: UIView] = [:]

    private let edgePan = UIScreenEdgePanGestureRecognizer()
    /// The page being swiped away, the one under it, and the shade on that.
    private var swipe: (page: UIView, below: UIView, dim: UIView, fromStack: Bool)?
    /// Let go far enough to go back; the page hasn't said it's going yet.
    private var swipeAwaitsPage = false

    // Durations close to UINavigationController's.
    private let slideDuration: TimeInterval = 0.4
    private let fadeDuration: TimeInterval = 0.15

    init(container: FeedContainerView) {
        self.container = container
        super.init()
        edgePan.edges = .left
        edgePan.isEnabled = false
        edgePan.delegate = self
        edgePan.addTarget(self, action: #selector(edgePanned))
        container.addGestureRecognizer(edgePan)
    }

    /// `from` and `to` name the tabs whose first screens these are, if any.
    func start(id: Int, kind: Kind, background: UIColor, from: String?, to: String?) {
        guard let container else { return }
        if kind == .swipe, swipeAwaitsPage {
            // Our own swipe: it's on screen already.
            swipeAwaitsPage = false
            currentID = id
            isReady = false
            return
        }
        finishNow()
        let webView = container.webView
        if kind == .swipe { // WebKit's: it animated already
            if !backStack.isEmpty { backStack.removeLast() }
            return
        }
        guard let old = webView.snapshotView(afterScreenUpdates: false) else { return }
        old.frame = webView.frame
        currentID = id
        isReady = false

        switch kind {
        case .push:
            let width = container.bounds.width
            let blank = placeholder(background: background, frame: webView.bounds)
            let dim = dimView(over: old)
            container.insertSubview(old, belowSubview: webView)
            webView.addSubview(blank)
            covers = [blank]
            extras = [old, dim]
            setEdgeShadow(on: webView, true)
            webView.transform = CGAffineTransform(translationX: width, y: 0)
            animate(slideDuration) {
                webView.transform = .identity
                old.transform = CGAffineTransform(translationX: -width * 0.3, y: 0)
                dim.alpha = 0.12
            } completion: { [weak self] in
                guard let self else { return }
                self.setEdgeShadow(on: webView, false)
                self.clearExtras()
            }
            // Kept for the way back.
            backStack.append(old)
            if backStack.count > maxBackStack { backStack.removeFirst() }

        case .pop:
            let below = backStack.popLast() ?? placeholder(background: background, frame: webView.frame)
            let dim = layOutPop(page: old, below: below)
            finishPop(page: old, below: below, dim: dim, velocity: 0)

        case .tab:
            backStack.removeAll()
            if let from { tabPictures[from] = old }
            if let to, let picture = tabPictures[to] {
                picture.transform = .identity
                picture.frame = webView.frame
                picture.alpha = 1
                container.insertSubview(picture, aboveSubview: webView)
                covers = [picture]
            } else {
                // First visit. Hold the old screen briefly; if the new one is
                // slow, show a blank page so the tap visibly did something.
                let blank = placeholder(background: background, frame: webView.frame)
                blank.alpha = 0
                container.insertSubview(old, aboveSubview: webView)
                container.insertSubview(blank, aboveSubview: old)
                covers = [old, blank]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                    guard let self, self.currentID == id, !self.isReady else { return }
                    UIView.animate(withDuration: 0.12) { blank.alpha = 1 }
                }
            }

        case .swipe:
            break
        }
        neverLeaveCovered()
    }

    /// The new page has drawn.
    func ready(id: Int) {
        guard id == currentID, !isReady else { return }
        isReady = true
        // Going back, the picture underneath is what's about to be there:
        // no need to swap it while things move.
        if animator == nil || covers.first?.superview is WKWebView { reveal() }
    }

    private func reveal() {
        timeout?.cancel()
        let views = covers
        covers = []
        UIView.animate(withDuration: fadeDuration, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            views.forEach { $0.alpha = 0 }
        } completion: { _ in
            // (Unless it's in use again already.)
            for view in views where !self.covers.contains(view) {
                view.removeFromSuperview()
                view.alpha = 1
            }
        }
    }

    /// A new transition started before the last one ended: end it at once.
    private func finishNow() {
        timeout?.cancel()
        if let animator {
            self.animator = nil
            animator.stopAnimation(true)
        }
        if let webView = container?.webView {
            webView.transform = .identity
            setEdgeShadow(on: webView, false)
        }
        for view in covers {
            view.layer.removeAllAnimations()
            view.removeFromSuperview()
            view.alpha = 1
        }
        covers = []
        clearExtras()
        swipe = nil
        swipeAwaitsPage = false
        currentID = -1
    }

    private func clearExtras() {
        for view in extras {
            view.removeFromSuperview()
            view.transform = .identity
        }
        extras = []
    }

    private func neverLeaveCovered() {
        timeout?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.isReady = true
            self.swipeAwaitsPage = false
            if self.animator == nil { self.reveal() }
        }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: work)
    }

    // MARK: - Going back

    /// The current page over the one below it, over the web view.
    private func layOutPop(page: UIView, below: UIView) -> UIView {
        guard let container else { return UIView() }
        let webView = container.webView
        below.transform = .identity
        below.frame = webView.frame
        below.alpha = 1
        let dim = dimView(over: below)
        dim.alpha = 0.12
        container.insertSubview(below, aboveSubview: webView)
        container.insertSubview(page, aboveSubview: below)
        setEdgeShadow(on: page, true)
        below.transform = CGAffineTransform(translationX: -container.bounds.width * 0.3, y: 0)
        covers = [below]
        extras = [page, dim]
        return dim
    }

    private func finishPop(page: UIView, below: UIView, dim: UIView, velocity: CGFloat) {
        guard let width = container?.bounds.width else { return }
        let left = max(1, width - page.transform.tx)
        animate(slideDuration, velocity: velocity / left) {
            page.transform = CGAffineTransform(translationX: width, y: 0)
            below.transform = .identity
            dim.alpha = 0
        } completion: { [weak self] in
            guard let self else { return }
            self.clearExtras()
            if self.isReady { self.reveal() }
        }
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        // One thing at a time.
        animator == nil && swipe == nil && !swipeAwaitsPage
    }

    /// The page's own scrolling and taps give way to the edge swipe.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        other is UIPanGestureRecognizer
    }

    @objc private func edgePanned(_ pan: UIScreenEdgePanGestureRecognizer) {
        guard let container else { return }
        let width = container.bounds.width
        let moved = max(0, pan.translation(in: container).x)
        switch pan.state {
        case .began:
            finishNow()
            guard let page = container.webView.snapshotView(afterScreenUpdates: false) else { return }
            page.frame = container.webView.frame
            let kept = backStack.last
            let below = kept ?? placeholder(background: container.backgroundColor ?? .systemBackground, frame: container.webView.frame)
            swipe = (page, below, layOutPop(page: page, below: below), kept != nil)
        case .changed:
            guard let swipe else { return }
            swipe.page.transform = CGAffineTransform(translationX: moved, y: 0)
            swipe.below.transform = CGAffineTransform(translationX: -(width - moved) * 0.3, y: 0)
            swipe.dim.alpha = 0.12 * (1 - moved / width)
        case .ended, .cancelled, .failed:
            guard let swipe else { return }
            self.swipe = nil
            let speed = pan.velocity(in: container).x
            if pan.state == .ended, moved + speed * 0.2 > width * 0.5 {
                if swipe.fromStack { backStack.removeLast() }
                isReady = false
                swipeAwaitsPage = true
                container.webView.callAsyncJavaScript("window.__ffSwipeBack()", arguments: [:], in: nil, in: .page)
                finishPop(page: swipe.page, below: swipe.below, dim: swipe.dim, velocity: speed)
                neverLeaveCovered()
            } else {
                animate(0.3) {
                    swipe.page.transform = .identity
                    swipe.below.transform = CGAffineTransform(translationX: -width * 0.3, y: 0)
                    swipe.dim.alpha = 0.12
                } completion: { [weak self] in
                    self?.finishNow()
                }
            }
        default:
            break
        }
    }

    // MARK: - Pieces

    private func animate(_ duration: TimeInterval, velocity: CGFloat = 0, _ animations: @escaping () -> Void, completion: @escaping () -> Void) {
        let timing = UISpringTimingParameters(dampingRatio: 1, initialVelocity: CGVector(dx: max(0, velocity), dy: 0))
        let animator = UIViewPropertyAnimator(duration: duration, timingParameters: timing)
        animator.addAnimations(animations)
        animator.addCompletion { [weak self] _ in
            self?.animator = nil
            completion()
        }
        self.animator = animator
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

    private func setEdgeShadow(on view: UIView, _ on: Bool) {
        view.layer.shadowColor = UIColor.black.cgColor
        view.layer.shadowOpacity = on ? 0.18 : 0
        view.layer.shadowRadius = 10
        view.layer.shadowOffset = CGSize(width: -3, height: 0)
        view.layer.shadowPath = on ? UIBezierPath(rect: view.bounds).cgPath : nil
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
