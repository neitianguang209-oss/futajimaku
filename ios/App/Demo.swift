#if SELFTEST
import UIKit
import WebKit

/// クラウドの iPhone・iPad(シミュレーター)での確かめ。本番のアプリには入らない。
/// 作りもののページを本物の住所で開いたことにし、いまの画面の様子を 0.3 秒ごとに state.json へ書き出す(UITests がそれを読む)
@MainActor
enum Demo {
    private static let env = ProcessInfo.processInfo.environment
    private static let root = env["FUTA_ROOT"] ?? "" // このリポジトリの場所(シミュレーターからは Mac のファイルが読める)
    private static let fake = env["FUTA_FAKE"] == "1"
    private static weak var shell: Shell?
    private static var plain: WKWebView?
    private static var n = 0
    private static var since: Date?

    private static func file(_ name: String) -> String { (try? String(contentsOfFile: root + "/test/pages/" + name, encoding: .utf8)) ?? "" }

    /// 台本より先に、2つの世界へ差し込む物
    static var scripts: [(String, WKContentWorld)] { fake ? [(file("fake.js"), .page), (file("fake.js"), .defaultClient)] : [] }

    /// 作りもののページの中身
    static func page(_ u: URL) -> String? {
        guard fake, let s = Service.of(u), s != .youtube else { return nil }
        return file(s.rawValue + ".html")
    }

    static func start(_ s: Shell) {
        shell = s
        if let key = env["FUTA_USED"], let used = Service(rawValue: key) { Keep.shared.use(used) }
        if let p = env["FUTA_PAGE"] {
            // 画面の部品だけの試験(test/core.html など)を、本物の WebKit で回す
            let w = WKWebView(frame: s.view.bounds, configuration: WKWebViewConfiguration())
            w.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            s.view.addSubview(w)
            plain = w
            w.loadFileURL(URL(fileURLWithPath: root + "/" + p), allowingReadAccessTo: URL(fileURLWithPath: root, isDirectory: true))
        } else if let u = env["FUTA_OPEN"].flatMap({ URL(string: $0) }), let k = Service.of(u) {
            s.open(k, u)
        }
        Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in MainActor.assumeIsolated { tick() } }
    }

    private static func tick() {
        guard let shell, let out = env["FUTA_STATE"] else { return }
        if let since, Date().timeIntervalSince(since) < 4 { return } // 前の返事を待っている
        since = Date()
        n += 1
        let site = plain == nil && shell.atSite
        let web = plain ?? (site ? shell.site!.web : shell.home.web)
        let b = shell.view.bounds
        let i = shell.view.safeAreaInsets
        let f = web.frame
        var o: [String: Any] = ["n": n, "w": b.width, "h": b.height, "insets": [i.left, i.right, i.top, i.bottom], "watching": shell.watching, "atSite": shell.atSite,
                                "service": shell.site?.service.rawValue ?? "", "web": [f.minX, f.minY, f.width, f.height], "sheet": shell.presentedViewController != nil,
                                "ios": UIDevice.current.systemVersion, "ver": Scripts.shared.pack.ver]
        let write = {
            since = nil
            guard JSONSerialization.isValidJSONObject(o), let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return }
            try? d.write(to: URL(fileURLWithPath: out), options: .atomic)
        }
        web.callAsyncJavaScript(file("state.js"), arguments: [:], in: nil, in: site ? .defaultClient : .page) { r in
            switch r {
            case let .success(v): o["page"] = (v as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } ?? NSNull()
            case let .failure(e): o["trouble"] = "\(e)"
            }
            guard site, fake else { return write() }
            web.callAsyncJavaScript("return JSON.stringify(window.calls || [])", arguments: [:], in: nil, in: .page) { r in
                if case let .success(v) = r, let t = v as? String { o["calls"] = (try? JSONSerialization.jsonObject(with: Data(t.utf8))) ?? NSNull() }
                write()
            }
        }
    }
}
#endif
