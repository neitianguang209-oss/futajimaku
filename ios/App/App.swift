import AVFoundation
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 消音のスイッチが入っていても、動画の音は出す
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        return true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var shell: Shell? { window?.rootViewController as? Shell }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.overrideUserInterfaceStyle = Keep.shared.look.style
        w.rootViewController = Shell()
        w.makeKeyAndVisible()
        window = w
        take(options.urlContexts)
        #if SELFTEST
        if let shell { Demo.start(shell) }
        #endif
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) { take(contexts) }

    // ショートカットなどから futajimaku://open?url=動画の住所 で呼ばれたとき
    private func take(_ contexts: Set<UIOpenURLContext>) {
        guard let u = contexts.first?.url, let c = URLComponents(url: u, resolvingAgainstBaseURL: false),
              let s = c.queryItems?.first(where: { $0.name == "url" })?.value else { return }
        shell?.open(text: s)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        shell?.awake()
        Task { await Scripts.shared.refresh() }
    }

    func sceneDidEnterBackground(_ scene: UIScene) { Sync.push() }
}

/// このアプリと端末の素性(記録に付ける)
@MainActor
enum Build {
    static let number = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""

    static let model: String = {
        var u = utsname()
        uname(&u)
        return withUnsafeBytes(of: &u.machine) { b in String(decoding: b.prefix(while: { $0 != 0 }), as: UTF8.self) }
    }()

    static var card: [String: Any] {
        ["app": number, "ver": Scripts.shared.pack.ver, "os": UIDevice.current.systemVersion, "model": model]
    }
}
