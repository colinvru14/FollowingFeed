import UIKit
import WebKit

/// Apple's search box and round header buttons (Back, +, notifications…),
/// drawn exactly over the page's own. Like NativeBars, they only stand in:
/// typing and taps are passed on to the page's versions underneath.
struct NativeHeaderState: Decodable, Equatable {
    struct Button: Decodable, Equatable {
        let id: String
        let label: String
        /// Middle of the page's icon, on screen.
        let x, y: CGFloat
        let dot: Bool
    }
    struct Search: Decodable, Equatable {
        /// On screen, or on the page if it scrolls along with it.
        let y, height: CGFloat
        let scrolls: Bool
        let text: String
        /// Showing recent searches or results, so there's something to cancel.
        let active: Bool
    }
    /// Primary / General / Requests, in Messages.
    struct Tabs: Decodable, Equatable {
        let y, height: CGFloat
        let titles: [String]
        let selected: Int
    }
    /// The screen's name, in the bar at the top.
    struct Title: Decodable, Equatable {
        let text: String
        let height: CGFloat
        /// The page's colour there.
        let color: [CGFloat]
    }
    let title: Title?
    let buttons: [Button]
    let search: Search?
    let tabs: Tabs?
}

final class NativeHeader: NSObject, UISearchBarDelegate {
    private let webView: WKWebView
    private let searchBar = UISearchBar()
    private let inboxTabs = UISegmentedControl()
    private let titleBar = UINavigationBar()
    private let titleEdge = ScrollEdge()
    private var scrollObservation: NSKeyValueObservation?
    private var buttons: [String: UIButton] = [:]

    private static let symbols = [
        "back": "chevron.backward", "create": "plus", "notifications": "heart",
        "options": "gearshape", "compose": "square.and.pencil",
    ]

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        titleEdge.isHidden = true
        webView.addSubview(titleEdge)
        let clear = UINavigationBarAppearance()
        clear.configureWithTransparentBackground()
        titleBar.standardAppearance = clear
        titleBar.scrollEdgeAppearance = clear
        titleBar.items = [UINavigationItem()]
        titleBar.isUserInteractionEnabled = false
        titleBar.isHidden = true
        webView.addSubview(titleBar)
        // Nothing to blur until the page has gone under the bar.
        scrollObservation = webView.scrollView.observe(\.contentOffset) { [weak self] scroll, _ in
            self?.titleEdge.alpha = min(1, max(0, scroll.contentOffset.y / 16))
        }
        searchBar.delegate = self
        searchBar.searchBarStyle = .minimal
        searchBar.placeholder = "Search"
        searchBar.autocapitalizationType = .none
        searchBar.autocorrectionType = .no
        searchBar.spellCheckingType = .no
        searchBar.tintColor = .label
        searchBar.isHidden = true
        webView.addSubview(searchBar)
        inboxTabs.isHidden = true
        inboxTabs.addTarget(self, action: #selector(inboxTabChanged), for: .valueChanged)
        webView.addSubview(inboxTabs)
    }

    func update(_ state: NativeHeaderState) {
        updateTitle(state.title)
        updateButtons(state.buttons)
        updateSearch(state.search)
        updateInboxTabs(state.tabs)
    }

    // MARK: - Title

    private func updateTitle(_ state: NativeHeaderState.Title?) {
        titleBar.isHidden = state == nil
        titleEdge.isHidden = state == nil
        guard let state else { return }
        if titleBar.topItem?.title != state.text { titleBar.topItem?.title = state.text }
        titleBar.frame = CGRect(x: 0, y: 0, width: webView.bounds.width, height: state.height)
        titleEdge.frame = CGRect(x: 0, y: 0, width: webView.bounds.width, height: state.height + 12)
        if state.color.count == 3 {
            titleEdge.color = UIColor(red: state.color[0] / 255, green: state.color[1] / 255, blue: state.color[2] / 255, alpha: 1)
        }
    }

    // MARK: - Buttons

    private func updateButtons(_ states: [NativeHeaderState.Button]) {
        for (id, button) in buttons where !states.contains(where: { $0.id == id }) {
            button.removeFromSuperview()
            buttons[id] = nil
        }
        for state in states {
            guard let symbol = Self.symbols[state.id] else { continue }
            let button = buttons[state.id] ?? makeButton(state.id, symbol: symbol)
            button.accessibilityLabel = state.label
            button.bounds = CGRect(x: 0, y: 0, width: 38, height: 38)
            button.center = CGPoint(x: state.x, y: state.y)
            button.viewWithTag(1)?.isHidden = !state.dot
        }
    }

    private func makeButton(_ id: String, symbol: String) -> UIButton {
        var style: UIButton.Configuration
        if #available(iOS 26.0, *) { style = .glass() } else { style = .plain() }
        style.image = UIImage(systemName: symbol)
        style.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)
        style.contentInsets = .zero
        style.cornerStyle = .capsule
        style.baseForegroundColor = .label
        let button = UIButton(configuration: style, primaryAction: UIAction { [weak self] _ in
            self?.webView.callAsyncJavaScript("window.__ffHeaderTap(id)", arguments: ["id": id], in: nil, in: .page)
        })
        if id == "create" {
            button.menu = UIMenu(children: [("Post", "square.grid.3x3"), ("Story", "plus.circle.dashed")].map { name, icon in
                UIAction(title: name, image: UIImage(systemName: icon)) { [weak self] _ in
                    self?.create(name)
                }
            })
            button.showsMenuAsPrimaryAction = true
        }
        let dot = UIView(frame: CGRect(x: 28, y: 1, width: 9, height: 9))
        dot.tag = 1
        dot.backgroundColor = .systemRed
        dot.layer.cornerRadius = 4.5
        dot.isUserInteractionEnabled = false
        button.addSubview(dot)
        webView.addSubview(button)
        buttons[id] = button
        return button
    }

    /// Opens Instagram's own + menu and picks from it once it has settled. If
    /// the item never turns up, that menu is left open to choose from.
    private func create(_ name: String) {
        webView.callAsyncJavaScript("window.__ffHeaderTap('create')", arguments: [:], in: nil, in: .page)
        func pick(_ triesLeft: Int) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                self?.webView.callAsyncJavaScript("return window.__ffCreate(name, last)", arguments: ["name": name, "last": triesLeft == 0], in: nil, in: .page) { result in
                    if case .success(let done) = result, done as? Bool == true { return }
                    if triesLeft > 0 { pick(triesLeft - 1) }
                }
            }
        }
        pick(4)
    }

    // MARK: - Primary / General / Requests

    private func updateInboxTabs(_ state: NativeHeaderState.Tabs?) {
        inboxTabs.isHidden = state == nil
        guard let state else { return }
        let titles = (0..<inboxTabs.numberOfSegments).map { inboxTabs.titleForSegment(at: $0) ?? "" }
        if titles != state.titles {
            inboxTabs.removeAllSegments()
            for (index, title) in state.titles.enumerated() { inboxTabs.insertSegment(withTitle: title, at: index, animated: false) }
        }
        if inboxTabs.selectedSegmentIndex != state.selected { inboxTabs.selectedSegmentIndex = state.selected }
        inboxTabs.frame = CGRect(x: 16, y: state.y + (state.height - 34) / 2, width: webView.bounds.width - 32, height: 34)
    }

    @objc private func inboxTabChanged() {
        webView.callAsyncJavaScript("window.__ffInboxTab(index)", arguments: ["index": inboxTabs.selectedSegmentIndex], in: nil, in: .page)
    }

    // MARK: - Search

    private func updateSearch(_ state: NativeHeaderState.Search?) {
        guard let state else {
            guard !searchBar.isHidden else { return }
            searchBar.isHidden = true
            searchBar.resignFirstResponder()
            webView.scrollView.keyboardDismissMode = .none
            return
        }
        searchBar.isHidden = false
        // Scrolling the results puts the keyboard away, as in other apps.
        webView.scrollView.keyboardDismissMode = .onDrag
        let height: CGFloat = 56
        // Under the title and buttons when it scrolls with the page.
        let home: UIView = state.scrolls ? webView.scrollView : webView
        if searchBar.superview !== home { home.addSubview(searchBar) }
        searchBar.frame = CGRect(x: 8, y: state.y + (state.height - height) / 2, width: webView.bounds.width - 16, height: height)
        // While you type, the box is ahead of the page: don't overwrite it.
        if !searchBar.isFirstResponder {
            if searchBar.text != state.text { searchBar.text = state.text }
            showCancel(state.active)
        }
    }

    private func showCancel(_ shown: Bool) {
        if searchBar.showsCancelButton != shown { searchBar.setShowsCancelButton(shown, animated: true) }
        // UIKit greys Cancel out once the keyboard is away.
        if shown { Self.controls(in: searchBar).forEach { $0.isEnabled = true } }
    }

    private static func controls(in view: UIView) -> [UIButton] {
        view.subviews.flatMap { ($0 as? UIButton).map { [$0] } ?? controls(in: $0) }
    }

    private func tellPage(_ action: String, _ text: String = "") {
        webView.callAsyncJavaScript("window.__ffSearch(action, text)", arguments: ["action": action, "text": text], in: nil, in: .page)
    }

    func searchBarTextDidBeginEditing(_ searchBar: UISearchBar) {
        showCancel(true)
        tellPage("begin")
    }

    func searchBarTextDidEndEditing(_ searchBar: UISearchBar) { tellPage("end") }

    func searchBar(_ searchBar: UISearchBar, textDidChange text: String) { tellPage("text", text) }

    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        searchBar.resignFirstResponder()
        showCancel(true)
    }

    func searchBarCancelButtonClicked(_ searchBar: UISearchBar) {
        searchBar.text = ""
        searchBar.resignFirstResponder()
        showCancel(false)
        tellPage("cancel")
    }
}

/// What's scrolled under the title bar blurs and fades into the page's colour
/// towards the top, like the scroll edges in Apple's apps.
private final class ScrollEdge: UIView {
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterial))
    private let blurMask = CAGradientLayer()
    private let tint = CAGradientLayer()
    var color: UIColor = .systemBackground {
        didSet { if color != oldValue { setTint() } }
    }

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        alpha = 0
        blurMask.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        blurMask.locations = [0, 0.7, 1]
        blur.layer.mask = blurMask
        addSubview(blur)
        layer.addSublayer(tint)
        tint.locations = [0, 0.6, 1]
        setTint()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func setTint() {
        tint.colors = [color.cgColor, color.withAlphaComponent(0.6).cgColor, color.withAlphaComponent(0).cgColor]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        blur.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        blurMask.frame = bounds
        tint.frame = bounds
        CATransaction.commit()
    }
}
