import UIKit
import WebKit

/// ホームの画面。中身は台本といっしょに届く1枚のページ(home.html)。自分のページだけを開き、よそのサイトは絶対に開かない
@MainActor
final class HomeView: NSObject {
    static let at = URL(string: "https://neitianguang209-oss.github.io/futajimaku/")!
    let web: WKWebView
    private weak var shell: Shell?
    private var ver = ""

    init(_ shell: Shell) {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .default()
        web = WKWebView(frame: shell.view.bounds, configuration: c)
        self.shell = shell
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "futaHome")
        web.isOpaque = false
        web.backgroundColor = UIColor(named: "LaunchBG")
        web.scrollView.backgroundColor = UIColor(named: "LaunchBG")
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        #if SELFTEST
        web.isInspectable = true
        #endif
        load()
    }

    private func load() {
        let p = Scripts.shared.pack
        ver = p.ver
        web.loadHTMLString(p.home, baseURL: HomeView.at)
    }

    /// ホームに戻ったとき。新しい版が届いていたら開き直し、そうでなければ一覧だけ新しくする
    func shown() {
        if Scripts.shared.pack.ver != ver { load() } else { web.evaluateJavaScript("window.futaShown && futaShown()", completionHandler: nil) }
    }

    private var hello: [String: Any] {
        let k = Keep.shared
        return ["app": Build.number, "level": Scripts.level, "ver": Scripts.shared.pack.ver, "phone": Service.phone, "key": k.key, "watch": k.watch, "logs": k.json("logs") ?? [Any](),
                "primeOther": k.primeOther, "clip": UIPasteboard.general.hasURLs || UIPasteboard.general.hasStrings, "last": shell?.site?.service.rawValue ?? "",
                "look": k.look.rawValue, "prefs": k.json("prefs") ?? NSNull()]
    }
}

extension HomeView: WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == HomeView.at.host, let o = m.body as? [String: Any], let name = o["name"] as? String else { return replyHandler(nil, "だめ") }
        let b = o["body"] as? [String: Any] ?? [:]
        let s = (b["service"] as? String).flatMap { Service(rawValue: $0) }
        switch name {
        case "hello":
            replyHandler(hello, nil)
        case "key":
            Keep.shared.key = b["value"] as? String ?? ""
            replyHandler(true, nil)
        case "open":
            let u = (b["url"] as? String).flatMap { URL(string: $0) }
            guard let s, u == nil || Service.of(u!) == s else { return replyHandler(nil, "開けない住所です") }
            shell?.open(s, u.map { s.fit($0) })
            replyHandler(true, nil)
        case "clip":
            // 押したときだけ読む(iPhone が「ペーストを許可」と聞くことがある)
            let t = UIPasteboard.general.url?.absoluteString ?? UIPasteboard.general.string ?? ""
            replyHandler(shell?.open(text: t) ?? false, nil)
        case "unwatch":
            if let s, let v = b["video"] as? String { Keep.shared.unsee(s.rawValue, v) }
            replyHandler(true, nil)
        case "prime":
            Keep.shared.primeOther = b["other"] as? Bool ?? false
            replyHandler(true, nil)
        case "look":
            guard shell?.look(b["style"]) == true else { return replyHandler(nil, "知らない明るさです") }
            replyHandler(true, nil)
        case "prefs":
            if let v = b["value"] {
                Keep.shared.set(v, "prefs")
                shell?.site?.got(["prefs": v])
            }
            replyHandler(true, nil)
        case "clear":
            guard let s else { return replyHandler(nil, "どのサービスか分かりません") }
            shell?.forget(s) { replyHandler(true, nil) }
        case "reload": // 新しい版が届いたので、ページを開き直す
            replyHandler(true, nil)
            load()
        case "update":
            Task { @MainActor in
                guard await Scripts.shared.refresh(force: true) else { return replyHandler(nil, "新しい中身を取り込めませんでした。電波か、アプリの入れ直しを確かめてください") }
                replyHandler(["ver": Scripts.shared.pack.ver, "changed": Scripts.shared.pack.ver != self.ver] as [String: Any], nil)
            }
        default:
            replyHandler(nil, "知らない頼みごと")
        }
    }
}

extension HomeView: WKNavigationDelegate, WKUIDelegate {
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url else { return decisionHandler(.cancel) }
        if u.scheme == "about" || (u.host == HomeView.at.host && u.path.hasPrefix(HomeView.at.path)) { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        if u.scheme == "https" { UIApplication.shared.open(u) }
    }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, u.scheme == "https" { UIApplication.shared.open(u) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { load() }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        shell?.present(a, animated: true)
    }
}
