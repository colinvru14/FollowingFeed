import SwiftUI

@main
struct FollowingFeedApp: App {
    // The strips behind the status bar and home indicator follow the page's
    // edge colours (e.g. Instagram's dark grey) instead of plain black/white.
    @State private var topBar: Color?
    @State private var bottomBar: Color?

    var body: some Scene {
        WindowGroup {
            FeedView { top, bottom in
                withAnimation(.easeInOut(duration: 0.2)) {
                    topBar = top.map { Color(uiColor: $0) }
                    bottomBar = bottom.map { Color(uiColor: $0) }
                }
            }
                .background(
                    VStack(spacing: 0) {
                        topBar ?? Color(.systemBackground)
                        bottomBar ?? Color(.systemBackground)
                    }
                    .ignoresSafeArea()
                )
                // Let WebKit handle the keyboard on its own, like Safari. If
                // SwiftUI also shrinks the web view, Instagram's fixed bottom
                // bar ends up a keyboard-height too high and text boxes can
                // lose focus mid-tap.
                .ignoresSafeArea(.keyboard)
                // The page runs behind Apple's tab bar (see NativeBars).
                .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}
