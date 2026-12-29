import UIKit
import WebKit

/// Apple's own tab bar and Following / Friends switch, standing in for the
/// ones on the page. The page's versions stay where they are, unseen:
/// inject.js reads their links, badge and position from them and reports here
/// whenever something changes. If it can't find Instagram's bar, ours goes
/// away and Instagram's shows again, so there's always a way around.
struct NativeBarState: Decodable {
    struct Tab: Decodable, Equatable {
        let kind: String
        let label: String
        let badge: String?
        let image: String?
    }
    struct Switch: Decodable, Equatable {
        /// Position on the page (not the screen), in points.
        let x, y, width, height: CGFloat
        /// Bottom of the page's fixed header, which the switch scrolls under.
        let clipTop: CGFloat
        let friends: Bool
    }
    /// The page's tab bar, or empty if this screen has none.
    let tabs: [Tab]
    let selected: Int?
    /// False while something covers the bar (a sheet, the keyboard…).
    let tabsVisible: Bool
    let feedSwitch: Switch?
}

final class NativeBars: NSObject, UITabBarDelegate {
    private weak var container: FeedContainerView?
    private let webView: WKWebView
    private let tabBar = UITabBar()
    private var tabs: [NativeBarState.Tab] = []
    private var photos: [String: UIImage] = [:]

    private let switchClip = UIView()
    private let feedSwitch = UISegmentedControl(items: ["Following", "Friends"])
    private var switchState: NativeBarState.Switch?
    private var scrollObservation: NSKeyValueObservation?

    init(container: FeedContainerView) {
        self.container = container
        webView = container.webView
        super.init()

        tabBar.delegate = self
        tabBar.tintColor = .label
        tabBar.isHidden = true
        container.tabBar = tabBar

        // Inside the page's own scroll view, so it moves with the page.
        switchClip.clipsToBounds = true
        switchClip.isHidden = true
        switchClip.addSubview(feedSwitch)
        webView.scrollView.addSubview(switchClip)
        feedSwitch.addTarget(self, action: #selector(switchChanged), for: .valueChanged)
        scrollObservation = webView.scrollView.observe(\.contentOffset) { [weak self] _, _ in self?.placeSwitch() }
    }

    func update(_ state: NativeBarState) {
        updateTabs(state)
        updateSwitch(state.feedSwitch)
    }

    // MARK: - Tab bar

    private func updateTabs(_ state: NativeBarState) {
        if !state.tabs.isEmpty, state.tabs != tabs {
            if state.tabs.map(\.kind) != tabs.map(\.kind) {
                tabBar.items = state.tabs.enumerated().map { UITabBarItem(title: nil, image: nil, tag: $0.offset) }
            }
            tabs = state.tabs
            for (item, tab) in zip(tabBar.items ?? [], tabs) {
                item.badgeValue = tab.badge
                item.accessibilityLabel = tab.label
                setIcon(of: item, for: tab)
            }
        }
        if let selected = state.selected, let items = tabBar.items, items.indices.contains(selected) {
            if tabBar.selectedItem !== items[selected] { tabBar.selectedItem = items[selected] }
        }
        container?.pageHasTabBar = !state.tabs.isEmpty
        setTabBarShown(!state.tabs.isEmpty && state.tabsVisible)
    }

    private func setTabBarShown(_ shown: Bool) {
        guard shown == tabBar.isHidden || (shown && tabBar.alpha < 1) else { return }
        if shown {
            if tabBar.isHidden { tabBar.alpha = 0 }
            tabBar.isHidden = false
        }
        UIView.animate(withDuration: 0.15, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.tabBar.alpha = shown ? 1 : 0
        } completion: { finished in
            if finished, !shown { self.tabBar.isHidden = true }
        }
    }

    private func setIcon(of item: UITabBarItem, for tab: NativeBarState.Tab) {
        let (name, selectedName) = switch tab.kind {
        case "home": ("house", "house.fill")
        case "search": ("magnifyingglass", "magnifyingglass")
        case "messages": ("paperplane", "paperplane.fill")
        case "profile": ("person.crop.circle", "person.crop.circle.fill")
        default: ("circle", "circle.fill")
        }
        guard tab.kind == "profile", let address = tab.image, let url = URL(string: address), url.scheme == "https" else {
            item.image = UIImage(systemName: name)
            item.selectedImage = UIImage(systemName: selectedName)
            return
        }
        // Your profile photo, as on Instagram's bar.
        if let photo = photos[address] {
            item.image = photo
            item.selectedImage = photo
            return
        }
        if item.image == nil {
            item.image = UIImage(systemName: name)
            item.selectedImage = UIImage(systemName: selectedName)
        }
        URLSession.shared.dataTask(with: url) { [weak self, weak item] data, _, _ in
            guard let photo = data.flatMap(UIImage.init(data:)).map(Self.roundIcon) else { return }
            DispatchQueue.main.async {
                guard let self, let item, self.tabs.contains(where: { $0.image == address }) else { return }
                self.photos = [address: photo]
                item.image = photo
                item.selectedImage = photo
            }
        }.resume()
    }

    private static func roundIcon(_ photo: UIImage) -> UIImage {
        let size = CGSize(width: 27, height: 27)
        return UIGraphicsImageRenderer(size: size).image { _ in
            let rect = CGRect(origin: .zero, size: size)
            UIBezierPath(ovalIn: rect).addClip()
            photo.draw(in: rect)
        }.withRenderingMode(.alwaysOriginal)
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard tabs.indices.contains(item.tag) else { return }
        webView.callAsyncJavaScript("window.__ffOpenTab(kind)", arguments: ["kind": tabs[item.tag].kind], in: nil, in: .page)
    }

    // MARK: - Following / Friends

    private func updateSwitch(_ state: NativeBarState.Switch?) {
        switchState = state
        switchClip.isHidden = state == nil
        guard let state else { return }
        let index = state.friends ? 1 : 0
        if feedSwitch.selectedSegmentIndex != index { feedSwitch.selectedSegmentIndex = index }
        placeSwitch()
    }

    /// The switch scrolls with the page, but has to go under its fixed header.
    private func placeSwitch() {
        guard let state = switchState else { return }
        let top = webView.scrollView.contentOffset.y + state.clipTop
        let full = CGRect(x: state.x, y: state.y, width: state.width, height: state.height)
        // A little room around it, for the glass bulging out while you drag.
        var clip = full.insetBy(dx: -10, dy: -10)
        let hidden = min(max(0, top - clip.minY), clip.height)
        clip.origin.y += hidden
        clip.size.height -= hidden
        switchClip.frame = clip
        feedSwitch.frame = full.offsetBy(dx: -clip.minX, dy: -clip.minY)
    }

    @objc private func switchChanged() {
        let tab = feedSwitch.selectedSegmentIndex == 1 ? "friends" : "following"
        webView.callAsyncJavaScript("window.__ffShowFeed(tab)", arguments: ["tab": tab], in: nil, in: .page)
    }
}
