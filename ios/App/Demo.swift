#if SELFTEST
import UIKit
import WebKit

/// クラウドの iPhone・iPad(シミュレーター)での確かめ。本番のアプリには入らない。
/// 作りもののページを本物の住所で開いたことにし、いまの画面の様子を 0.3 秒ごとに state.json へ書き出す(UITests がそれを読む)。
/// UITests からの合図(FUTA_CMD のファイル)も受け取る
@MainActor
enum Demo {
    private static let env = ProcessInfo.processInfo.environment
    private static let root = env["FUTA_ROOT"] ?? "" // このリポジトリの場所(シミュレーターからは Mac のファイルが読める)
    private static let fake = env["FUTA_FAKE"] == "1"
    private static weak var shell: Shell?
    private static var plain: WKWebView?
    private static var n = 0
    private static var since: Date?
    private static var bare = false // YouTube を、1行だけのページにする(合図で開いたとき)
    private static var began = Date.distantPast // 見始めた時
    private static var seen = false
    private static var zooms: [[Double]] = [] // 見始めてからの、ページの倍率の変わり目 [ミリ秒, 倍率, いちばん小さい倍率, 中身の幅, 枠の幅, 位置x, 位置y]

    private static func zoom(_ s: Shell) {
        guard let web = s.site?.web else { return }
        if s.watching != seen {
            seen = s.watching
            if seen { (began, zooms) = (Date(), []) }
        }
        guard seen else { return }
        let v = web.scrollView
        let x = [v.zoomScale, v.minimumZoomScale, v.contentSize.width, web.frame.width, v.contentOffset.x, v.contentOffset.y].map { (Double($0) * 1000).rounded() / 1000 }
        if let l = zooms.last, Array(l.dropFirst()) == x { return }
        zooms.append([(Date().timeIntervalSince(began) * 1000).rounded()] + x)
        if zooms.count > 60 { zooms.removeFirst() }
    }

    private static let born = Date()
    private static var loads: [String] = [] // ページの読み込みの変わり目「ミリ秒 読み込み中か 中身の番号/これから出る中身の番号 住所」

    private static func pid(_ w: WKWebView, _ key: String = "_webProcessIdentifier") -> Int {
        w.responds(to: NSSelectorFromString(key)) ? (w.value(forKey: key) as? NSNumber)?.intValue ?? 0 : -1
    }

    private static func load(_ s: Shell) {
        guard let w = s.site?.web else { return }
        let x = "\(w.isLoading ? "読込中" : "－") \(pid(w))/\(pid(w, "_provisionalWebProcessIdentifier")) \(w.url?.absoluteString ?? "なし")"
        if loads.last?.hasSuffix(x) == true { return }
        loads.append("\(Int(Date().timeIntervalSince(born) * 1000)) " + x)
        if loads.count > 40 { loads.removeFirst() }
    }

    private static func file(_ name: String) -> String { (try? String(contentsOfFile: root + "/test/pages/" + name, encoding: .utf8)) ?? "" }

    /// 台本より先に、2つの世界へ差し込む物
    static var scripts: [(String, WKContentWorld)] { fake ? [(file("fake.js"), .page), (file("fake.js"), .defaultClient)] : [] }

    /// 作りもののページの中身
    static func page(_ u: URL) -> String? {
        guard let s = Service.of(u) else { return nil }
        if s == .youtube { return bare ? line : nil }
        return fake ? file(s.rawValue + ".html") : nil
    }

    /// 1行だけのページ。サイトに届いている明るさを、そのまま字にする
    private static let line = """
    <!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>作りもの</title>
    <style>:root{color-scheme:light dark;background:Canvas;color:CanvasText;font:17px sans-serif}</style><body><script>
    const m = matchMedia('(prefers-color-scheme: light)');
    const say = () => (document.body.textContent = '作りもののページ・' + (m.matches ? '明るい' : '暗い'));
    m.addEventListener('change', say);
    say();
    </script>
    """

    /// UITests からの合図(1行に1つ)。やり終えてからファイルを消す(UITests は、消えるのを待っている)
    private static func obey(_ s: Shell) {
        guard let path = env["FUTA_CMD"], let text = try? String(contentsOfFile: path, encoding: .utf8) else { return }
        for row in text.split(separator: "\n") {
            let a = row.split(separator: " ").map(String.init)
            let x = a.count > 1 ? a[1] : ""
            switch a.first ?? "" {
            case "open": // open youtube / open netflix 住所
                let u = a.count > 2 ? URL(string: a[2]) : nil
                bare = u == nil
                if let k = Service(rawValue: x) { s.open(k, u) }
            case "watch": s.watch(x == "1", next: x == "next") // watch 1 / watch 0 / watch next
            case "home": s.goHome()
            case "look": _ = s.look(x)
            case "drop": // 端末の都合で、ページの中身が止められたことにする
                if let w = s.site?.web, pid(w) > 0 { kill(pid_t(pid(w)), SIGKILL) }
            default: break
            }
        }
        try? FileManager.default.removeItem(atPath: path)
    }

    /// 地の色の明るさ(0 が黒、1 が白)
    private static func tone(_ v: UIView?) -> Double {
        var w: CGFloat = -1
        if let v { v.backgroundColor?.resolvedColor(with: v.traitCollection).getWhite(&w, alpha: nil) }
        return Double(w)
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
        Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in MainActor.assumeIsolated { if let shell { zoom(shell); load(shell) } } }
    }

    private static func tick() {
        guard let shell, let out = env["FUTA_STATE"] else { return }
        obey(shell)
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
        // 端末の持ち方(held)と画面の向き(face)は、合っていれば同じ数になる(縦 1、横 3 か 4)
        let rail = shell.view.subviews.first { $0 is Rail }
        let r = rail?.isHidden == false ? rail!.frame : .zero
        o["step"] = shell.step.rawValue
        o["held"] = UIDevice.current.orientation.rawValue
        o["face"] = shell.view.window?.windowScene?.interfaceOrientation.rawValue ?? 0
        o["rail"] = [r.minX, r.minY, r.width, r.height]
        o["look"] = Keep.shared.look.rawValue
        o["light"] = web.traitCollection.userInterfaceStyle == .light
        o["tone"] = [tone(rail), tone(shell.view)]
        o["zooms"] = zooms
        o["loads"] = loads
        o["pid"] = pid(web)
        o["logs"] = (Keep.shared.json("logs") as? [[String: Any]] ?? []).prefix(4).map { "\($0["kind"] ?? "") \($0["n"] ?? "") \($0["t"] ?? "")" }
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
