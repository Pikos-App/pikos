import UIKit

/// What a long press on the app's icon offers. The raw values are the item types `project.yml`
/// declares in `UIApplicationShortcutItems`, which is what puts the items on the icon.
enum HomeScreenAction: String {
    case quickAdd = "app.pikos.quick-add"
    case newPage = "app.pikos.new-page"
    case search = "app.pikos.search"
}

/// SwiftUI has no hook of its own for home-screen quick actions, so the app supplies its scene's
/// delegate. SwiftUI still builds the window and receives links and activities itself.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication, configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self

        return configuration
    }
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
    /// The action that launched the app arrives here, and never at `performActionFor`.
    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions
    ) {
        guard let item = options.shortcutItem else { return }
        Route.shared.homeScreenAction = HomeScreenAction(rawValue: item.type)
    }

    func windowScene(
        _ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem
    ) async -> Bool {
        guard let action = HomeScreenAction(rawValue: item.type) else { return false }
        Route.shared.homeScreenAction = action

        return true
    }
}
