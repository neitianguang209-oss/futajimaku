import UIKit
import WebKit

/// 1つのサービスを開く画面。台本を差し込み、台本からの頼みごとに答える
@MainActor
final class SiteView: NSObject {
    let service: Service
    let web: WKWebView
    private weak var shell: Shell?
    private var ver = ""
    private var falls: [Date] = []
    private var eye: NSKeyValueObservation?
    private var want: URL?
    private var miss: URL? // 開けなかった住所。「もう一度ためす」は、ここを開く
    private var turns = 0 // 住所を頼んだ回数(待っているあいだに、本人が別の所を開いたかを見分ける)
    private var here: [String: Any]? // いま見ている動画と、見ている所(台本が15秒ごとに知らせる)
    private var folds = 0 // 止められて開き直したために、履歴で同じ作品が重なっている数
    private var folding = false
    private var rest = false // 本人が止めておいた作品を開き直すところ

    init(_ s: Service, _ shell: Shell) {
        service = s
        web = s.web(shell.view.bounds)
        self.shell = shell
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        // 受け口は、サイトからは見えない側(defaultClient)にだけ置く
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .defaultClient, name: "futa")
        arm()
        eye = web.observe(\.estimatedProgress, options: [.new]) { [weak self] w, _ in
            MainActor.assumeIsolated { self?.shell?.loading(w.estimatedProgress) }
        }
    }

    func close() {
        eye = nil
        let u = web.configuration.userContentController
        u.removeAllScriptMessageHandlers()
        u.removeAllUserScripts()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.stopLoading()
        web.removeFromSuperview()
    }

    /// 台本を(新しい版が届いていれば入れ替えて)差し込む
    private func arm() {
        let p = Scripts.shared.pack
        guard p.ver != ver || ver.isEmpty else { return }
        ver = p.ver
        let u = web.configuration.userContentController
        u.removeAllUserScripts()
        #if SELFTEST
        for (code, world) in Demo.scripts { u.addUserScript(WKUserScript(source: code, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world)) }
        #endif
        u.addUserScript(WKUserScript(source: p.hook, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        u.addUserScript(WKUserScript(source: p.view, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
    }

    /// まだ何も出ていないか、開けなかった住所が残っている
    var stuck: Bool { miss != nil || web.url == nil || web.url?.scheme == "about" }

    func go(_ url: URL) {
        turns += 1
        folding = false
        rest = false
        want = url
        miss = nil
        #if SELFTEST
        if let html = Demo.page(url) {
            web.loadSimulatedRequest(URLRequest(url: url), responseHTML: html)
            return
        }
        #endif
        web.load(URLRequest(url: url))
    }

    func again() {
        if let u = miss ?? want { go(u) } else if stuck { go(service.home) } else { reload() }
    }

    private func reload() {
        #if SELFTEST
        // 作りもののページは、読み直すと本物のサイトにつながってしまう(中身が止められた直後は、住所が空になる)
        if let u = web.url ?? web.backForwardList.currentItem?.url, Demo.page(u) != nil { return go(u) }
        #endif
        web.reload()
    }

    /// 1つ前のページへ。開き直しで同じ作品が重なっているときは、その分も戻る。戻れなければ false
    func back() -> Bool {
        let l = web.backForwardList.backList
        guard !l.isEmpty else { return false }
        turns += 1 // 開き直しを待っているところなら、やめる
        want = nil
        web.go(to: l[max(0, l.count - 1 - folds)])
        return true
    }

    /// 字幕の画面を見ている間は、ページそのものが動かないようにする
    func still(_ on: Bool) {
        let v = web.scrollView
        if on {
            miss = nil // 動画が見られているので、前に開けなかったことはもう関係ない
            shell?.trouble(false)
            v.setZoomScale(v.minimumZoomScale, animated: false)
            v.setContentOffset(.zero, animated: false)
        }
        v.isScrollEnabled = !on
        v.pinchGestureRecognizer?.isEnabled = !on
        web.allowsBackForwardNavigationGestures = !on
    }

    /// 見ている間の、ページの倍率と位置を合わせ直す。枠の大きさが変わった直後は、WebKit が前の幅から計算した倍率のまま、
    /// 少し大きく出ることがある(横向きの帯がある画面から見始めたとき、右と下が切れた)。見ている間は指で拡大できないので、ずれていたら必ず戻してよい
    func pin() {
        let v = web.scrollView
        guard shell?.watching == true, v.minimumZoomScale > 0 else { return }
        if abs(v.zoomScale - v.minimumZoomScale) > 0.002 { v.setZoomScale(v.minimumZoomScale, animated: false) }
        if v.contentOffset != .zero { v.setContentOffset(.zero, animated: false) }
    }

    // MARK: 台本へ

    private var frameNow: [String: Double] {
        let b = web.bounds
        let s = web.safeAreaInsets
        let t = shell?.watching == true ? shell?.top ?? s.top : s.top
        return ["w": Double(b.width), "h": Double(b.height), "l": Double(s.left), "r": Double(s.right), "t": Double(t), "b": Double(s.bottom)]
    }

    func sendFrame() {
        web.callAsyncJavaScript("if (window.FutaView) FutaView.frame(g)", arguments: ["g": frameNow], in: nil, in: .defaultClient, completionHandler: nil)
    }

    /// ホームで変えた設定を、開いたままのページの台本にも届ける(台本が古い値を持ったままだと、あとで書き戻される)
    func got(_ o: [String: Any]) {
        web.callAsyncJavaScript("if (window.FutaView && FutaView.got) FutaView.got(o)", arguments: ["o": o], in: nil, in: .defaultClient, completionHandler: nil)
    }

    func report(_ done: @escaping (String, [String: Any]) -> Void) {
        let head = "アプリ \(Build.number) 台本 \(Scripts.shared.pack.ver)\niOS \(UIDevice.current.systemVersion) \(Build.model)\n"
        var once = false
        let end = { (t: String, d: [String: Any]) in
            if once { return }
            once = true
            done(head + t, d)
        }
        // 台本が返事をしないときも、10秒で切り上げて分かる所まで見せる
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
            end("台本から返事がありません\n\(self?.web.url?.host ?? "ページなし")", ["error": "返事なし", "host": self?.web.url?.host ?? ""])
        }
        web.callAsyncJavaScript("return window.FutaView ? await FutaView.report() : null", arguments: [:], in: nil, in: .defaultClient) { r in
            guard case let .success(v) = r, let o = v as? [String: Any], let t = o["text"] as? String else { return end("このページでは、台本が動いていません", ["error": "台本なし"]) }
            end(t, o["data"] as? [String: Any] ?? [:])
        }
    }
}

// MARK: - 台本からの頼みごと

extension SiteView: WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, let o = m.body as? [String: Any], let name = o["name"] as? String else { return replyHandler(nil, "だめ") }
        let b = o["body"] as? [String: Any] ?? [:]
        let later = { (work: @escaping () async throws -> Any) in
            Task { @MainActor in
                do { replyHandler(try await work(), nil) } catch { replyHandler(nil, error.localizedDescription) }
            }
            return
        }
        switch name {
        case "start":
            let k = Keep.shared
            replyHandler(["prefs": k.json("prefs") ?? NSNull(), "picks": k.json("picks") ?? NSNull(), "has": ["book", "look", "cloud"], "look": k.look.rawValue, "frame": frameNow, "folds": folds, "rest": rest] as [String: Any], nil)
            rest = false
        case "keep":
            if let n = b["name"] as? String, ["prefs", "picks"].contains(n), let v = b["value"] { Keep.shared.set(v, n) }
            replyHandler(true, nil)
        case "screen":
            let on = b["on"] as? Bool ?? false
            if on { here = nil } // 前の話の「見ている所」を、次の話のものと取りちがえないように
            shell?.watch(on, next: b["next"] as? Bool ?? false)
            replyHandler(true, nil)
        case "look":
            guard shell?.look(b["style"]) == true else { return replyHandler(nil, "知らない明るさです") }
            replyHandler(true, nil)
        case "buzz":
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            replyHandler(true, nil)
        case "watch":
            here = b
            Keep.shared.seen(b)
            Sync.watch(b)
            replyHandler(true, nil)
        case "log":
            Log.add(b["kind"] as? String ?? "記録", b)
            replyHandler(true, nil)
        case "book":
            guard let w = b["word"] as? String, !w.isEmpty else { return replyHandler(nil, "言葉がありません") }
            let v = UIReferenceLibraryViewController(term: w)
            v.modalPresentationStyle = .formSheet
            shell?.present(v, animated: true)
            replyHandler(true, nil)
        case "get":
            let u = b["url"] as? String ?? ""
            later { try await Cloud.subtitle(u) }
        case "cloud":
            let a = b["action"] as? String ?? ""
            switch a {
            case "": replyHandler(nil, "知らない頼みごと")
            case "save", "unsave": later { try await Cloud.rpc(a, b) }
            default: later { try await Cloud.ai(b) } // 裏側の仕事が増えてもアプリを入れ直さなくて済むように、中身は見ないで通す
            }
        default:
            replyHandler(nil, "知らない頼みごと")
        }
    }
}

// MARK: - ページの移り変わり

extension SiteView: WKNavigationDelegate {
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, preferences p: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        // 純正アプリや App Store を開こうとする住所は、ここで止める
        guard let s = a.request.url?.scheme?.lowercased(), ["https", "http", "about", "blob", "data"].contains(s) else { return decisionHandler(.cancel, p) }
        if a.targetFrame?.isMainFrame ?? true {
            arm()
            p.preferredContentMode = service.desktop ? .desktop : .mobile
        }
        // +2 は「純正アプリに渡さず、このまま開く」(https の住所でも、純正アプリが入っていると横取りされるため)
        decisionHandler(WKNavigationActionPolicy(rawValue: WKNavigationActionPolicy.allow.rawValue + 2) ?? .allow, p)
    }

    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(r.canShowMIMEType ? .allow : .cancel)
    }

    func webView(_ w: WKWebView, didCommit n: WKNavigation!) {
        miss = nil
        here = nil
        folds = folding ? folds + 1 : 0
        folding = false
        want = nil // 開けたので、頼んだ住所はもう要らない(次の「更新」は、いまのページを読み直す)
        shell?.trouble(false)
        shell?.watch(false, next: true) // ページが丸ごと入れ替わった。字幕の画面は、必要なら台本がまた開く(それまで、向きは今のまま)
    }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { sendFrame() }

    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let e = e as NSError
        if e.domain == NSURLErrorDomain, e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" { return } // こちらで止めたもの
        miss = e.userInfo[NSURLErrorFailingURLErrorKey] as? URL ?? want
        shell?.trouble(true)
    }

    // 端末の都合で中身が止められたら(長く裏に置いたあとなど)、開き直す。見ている途中だったら、その続きから。続けて起きるときは、本人に任せる
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        // 開ききる前に止められたときは、頼まれた住所を開き直す(まだ何も開けていないページは、読み直しても真っ白のまま)
        let seen = shell?.watching == true ? scene : nil
        let next = seen ?? want
        let idle = seen != nil && here?["paused"] as? Bool == true
        shell?.watch(false, next: true)
        falls = falls.filter { Date().timeIntervalSince($0) < 300 } + [Date()]
        Log.add("落ちた", ["service": service.rawValue, "n": falls.count, "t": here?["t"] ?? 0])
        if falls.count > 3 {
            miss = next // 「もう一度ためす」で、見ていた所や、頼まれた住所を開く
            shell?.trouble(true)
            return
        }
        // 裏から戻った直後なら、新しい台本が届くのを少し待ってから開き直す(先に開くと、1つ前の版のまま見ることになる)
        want = next ?? w.url ?? w.backForwardList.currentItem?.url // 待っているあいだに「更新」を押したときも、同じページが開くように
        let n = turns
        Task { [weak self] in
            await Scripts.shared.soon(3)
            guard let self, self.turns == n, self.web.navigationDelegate != nil else { return }
            guard let next else {
                self.want = nil
                return self.reload()
            }
            self.go(next)
            self.folding = seen != nil
            self.rest = idle
        }
    }

    /// 見ている所から開く住所。読み直すだけだと、プライムは作品のページに戻り、ほかは開いたときの場所からになることがある
    private var scene: URL? {
        guard let s = here?["url"] as? String, var u = URLComponents(string: s), let t = here?["t"] as? NSNumber else { return nil }
        let at = max(0, t.intValue - 2)
        var q = (u.queryItems ?? []).filter { !["t", "autoplay"].contains($0.name) }
        q.append(URLQueryItem(name: "t", value: service == .youtube ? "\(at)s" : "\(at)"))
        if service == .prime { q.append(URLQueryItem(name: "autoplay", value: "1")) }
        u.queryItems = q
        return u.url
    }
}

// MARK: - 確認の窓・新しい窓

extension SiteView: WKUIDelegate {
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, ["https", "http"].contains(u.scheme?.lowercased() ?? "") { w.load(a.request) } // 新しい窓は作らず、同じ画面で開く
        return nil
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        ask(a)
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        ask(a)
    }

    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText t: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addTextField { $0.text = t }
        a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text ?? "") })
        ask(a)
    }

    private func ask(_ a: UIAlertController) {
        var top: UIViewController? = shell
        while let x = top?.presentedViewController { top = x }
        top?.present(a, animated: true)
    }

    // カメラとマイクは、どのサイトにも使わせない
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
}
