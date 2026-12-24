import UIKit
import XCTest

/// クラウドの iPhone・iPad で、本物の指の動きをまねて確かめる。
/// 画面の様子は、アプリ(Demo.swift)が書き出す state.json を読む。アプリへの合図は cmd.txt に書く。結果は ios/out/<phone|pad>/ に置く。
/// クラウドの Mac は遅く、押すまでに何秒もかかることがある。短い間だけ出る物は「変わり目の記録」(ev)で確かめ、帯のボタンは動画を止めてから押す
final class FlowTests: XCTestCase {
    private static let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path
    private static var phone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
    /// 試験の道具の2回押しは、指を離すのと同時に次を押す(すき間 0 秒。人の指では起きない)。iOS 26 の WebKit はその2回目をページに届けず、iOS 27 は届ける。
    /// だから、2回押しは iOS 27 の台で確かめる
    private static var twice: Bool { ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27 }
    private static var out: String { root + "/ios/out/" + (phone ? "phone" : "pad") }
    private static var fails = 0
    private var file: String { FlowTests.out + "/state.json" }
    private var cmd: String { FlowTests.out + "/cmd.txt" }
    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = true
        try? FileManager.default.createDirectory(atPath: FlowTests.out, withIntermediateDirectories: true)
    }

    override func tearDown() {
        app?.terminate()
        super.tearDown()
    }

    // MARK: 道具

    private func start(_ env: [String: String]) {
        if app != nil { app.terminate() } // 前のアプリが動いたままだと、消した様子をもう一度書いてしまい、前の画面の様子を読むことになる
        for f in [file, cmd] { try? FileManager.default.removeItem(atPath: f) }
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
        app.launchEnvironment = env.merging(["FUTA_ROOT": FlowTests.root, "FUTA_STATE": file, "FUTA_CMD": cmd]) { a, _ in a }
        app.launch()
    }

    private struct Now {
        let o: [String: Any]
        var p: [String: Any] { o["page"] as? [String: Any] ?? [:] }
        func s(_ k: String) -> String { p[k] as? String ?? "" }
        func n(_ k: String) -> Double { (p[k] as? NSNumber)?.doubleValue ?? 0 }
        func b(_ k: String) -> Bool { p[k] as? Bool ?? false }
        func on(_ k: String) -> Bool { o[k] as? Bool ?? false }
        var wide: Bool { (o["w"] as? Double ?? 0) > (o["h"] as? Double ?? 0) }
        var buttons: [String: [Double]] { p["btn"] as? [String: [Double]] ?? [:] }
        var words: [[Any]] { p["w"] as? [[Any]] ?? [] }
        var names: [[Any]] { p["nm"] as? [[Any]] ?? [] }
        /// 2つの字幕がそろって出ている
        var ready: Bool { b("ui") && !s("a").isEmpty && !s("b").isEmpty }
        var both: Bool { !s("A").isEmpty && !s("B").isEmpty }
        /// 変わり目の記録: [番号, 何が, どうなった]
        var ev: [[Any]] { p["ev"] as? [[Any]] ?? [] }
        var mark: Int { (ev.last?.first as? NSNumber)?.intValue ?? 0 }
        /// mark より後に、key が value になったことがある(いまは戻っていてもよい)
        func did(_ key: String, _ value: String, _ mark: Int) -> Bool {
            ev.contains { ($0[0] as? NSNumber)?.intValue ?? 0 > mark && $0[1] as? String == key && $0[2] as? String == value }
        }

        // ここから下は、アプリの側の値(向き・枠・明るさ)
        func i(_ k: String) -> Int { (o[k] as? NSNumber)?.intValue ?? 0 }
        func t(_ k: String) -> String { o[k] as? String ?? "" }
        func a(_ k: String) -> [Double] { o[k] as? [Double] ?? [] }
        var w: Double { o["w"] as? Double ?? 0 }
        var h: Double { o["h"] as? Double ?? 0 }
        func near(_ k: String, _ f: [Double]) -> Bool { a(k).count == f.count && zip(a(k), f).allSatisfy { abs($0 - $1) < 0.6 } }
        /// まわり(帯・上の空き)の色の明るさ
        func tone(_ r: ClosedRange<Double>) -> Bool { a("tone").count == 2 && a("tone").allSatisfy { r.contains($0) } }
        /// 字幕の画面が、横長の画面いっぱいに、帯なしで出ている
        var full: Bool {
            let s = a("insets") // 空き: 左・右・上・下
            guard on("watching"), wide, s.count == 4, s[0] > 0 else { return false }
            return near("web", [0, 0, w, h]) && near("rail", [0, 0, 0, 0])
        }
        /// 帯とページが、いまの向きどおりに並んでいる
        var placed: Bool {
            let s = a("insets")
            guard s.count == 4, on("atSite"), !on("watching") else { return false }
            if wide {
                let bar = max(s[0], 58)
                let page = w - bar - (i("face") == 4 ? s[1] : 0) // カメラの穴が右に来る向きでは、右も空ける
                return s[0] > 0 && near("rail", [0, 0, bar, h]) && near("web", [bar, 0, page, h])
            }
            let bar = 50 + max(s[3] - 8, 0)
            let page = h - bar - s[2]
            return s[0] == 0 && near("rail", [0, h - bar, w, bar]) && near("web", [0, s[2], w, page])
        }
    }

    private var now: Now {
        guard let d = FileManager.default.contents(atPath: file), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return Now(o: [:]) }
        return Now(o: o)
    }

    private func log(_ s: String) {
        let path = FlowTests.out + "/result.txt"
        if !FileManager.default.fileExists(atPath: path) { FileManager.default.createFile(atPath: path, contents: nil) }
        guard let f = FileHandle(forWritingAtPath: path) else { return }
        f.seekToEndOfFile()
        f.write(Data((s + "\n").utf8))
        f.closeFile()
    }

    private func pause(_ sec: Double) { RunLoop.current.run(until: Date().addingTimeInterval(sec)) }

    @discardableResult
    private func see(_ name: String, _ sec: Double = 12, _ ok: (Now) -> Bool) -> Bool {
        let end = Date().addingTimeInterval(sec)
        while true {
            if ok(now) {
                log("○ " + name)
                return true
            }
            if Date() > end { break }
            pause(0.15)
        }
        let d = (try? JSONSerialization.data(withJSONObject: now.o, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) } ?? "様子が読めない"
        FlowTests.fails += 1
        log("× \(name) (写真 fail-\(FlowTests.fails))\n    \(d.prefix(2600))\n    指 \(now.p["tips"] ?? "")")
        shot("fail-\(FlowTests.fails)")
        XCTFail(name)
        return false
    }

    /// 写真の名前は英数字だけにする(日本語や記号があると、受け渡しでつまずく)
    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: FlowTests.out + "/" + name + ".png"))
    }

    /// 回り終わってから撮る
    private func calm(_ name: String) {
        pause(1.2)
        shot(name)
    }

    /// ページの中の位置(px)を、画面の位置に直す
    private func point(_ x: Double, _ y: Double) -> XCUICoordinate {
        let v = now
        let f = v.o["web"] as? [Double] ?? [0, 0, 1, 1]
        let k = f[2] / max(v.n("iw"), 1)
        return app.windows.firstMatch.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: f[0] + x * k, dy: f[1] + y * k))
    }

    private func press(_ label: String) {
        // 帯が消えて字幕が下がる途中などは、押す所が動いている。クラウドの台は描くのが遅れるので、場所が落ち着くまで待ってから押す
        let end = Date().addingTimeInterval(5)
        var last: [Double]?
        var n = -1
        while Date() < end {
            let v = now
            if v.i("n") != n {
                let p = v.buttons[label]
                if let p, let q = last, abs(p[0] - q[0]) < 1.5, abs(p[1] - q[1]) < 1.5 { break }
                (last, n) = (p, v.i("n"))
            }
            pause(0.1)
        }
        guard let p = now.buttons[label] else {
            log("× ボタンが無い: " + label)
            return XCTFail("ボタンが無い: " + label)
        }
        point(p[0], p[1]).tap()
    }

    /// 画面のまん中(字幕やボタンの無い所)
    private func empty() -> XCUICoordinate { point(now.n("iw") * 0.5, now.n("ih") * 0.2) }

    /// 新しい文が出た所まで待つ(押すまでに、文が終わってしまわないように)
    private func fresh() {
        let a = now.s("A")
        let end = Date().addingTimeInterval(22)
        while Date() < end {
            let x = now.s("A")
            if !x.isEmpty, x != a { return }
            pause(0.1)
        }
    }

    /// ボタンや字の大きさが、画面に合っている(パソコン用のページは縮めて表示されるので、そのぶん大きく作る)
    private func fits(_ name: String) {
        see(name, 6) { v in
            let f = v.o["web"] as? [Double] ?? []
            return f.count == 4 && abs(v.n("z") / max(v.n("iw") / max(f[2], 1), 1) - 1) < 0.03
        }
    }

    /// 見ている間、ページがちょうど画面の幅に収まっている(大きく出て、右や下が切れていない)。倍率の変わり目も書き残す
    private func snug(_ name: String) {
        see(name, 8) { v in
            guard let z = (v.o["zooms"] as? [[Double]])?.last, z.count == 7 else { return false }
            return abs(z[1] - z[2]) < 0.003 && abs(z[3] - v.w) < 1.5 && z[5] == 0 && z[6] == 0
        }
        let all = (now.o["zooms"] as? [[Double]] ?? []).map { $0.map { String(format: "%g", $0) }.joined(separator: "/") }
        log("・倍率の動き(ミリ秒/倍率/最小/中身/枠/x/y): " + all.joined(separator: " "))
    }

    /// まん中を2回押して止める。帯は出たままになるので、あわてずに押せる
    private func hold() {
        if now.b("paused") {
            if !now.b("bars") { empty().tap() }
        } else if FlowTests.twice {
            // 帯が出ると、押した所のすぐ下に大きな再生ボタンが来る。それが勝手に押されないかも、ここで確かめる
            point(now.n("iw") * 0.5, now.n("ih") * (now.wide ? 0.43 : 0.5)).doubleTap()
            pause(1)
        }
        if FlowTests.twice, see("まん中を2回押すと止まり、帯が出たままになる", 8, { $0.b("paused") && $0.b("bars") }) { return }
        // 2回押しを使わないとき・だめだったときは、帯を出してから、まん中のボタンで止める
        for _ in 0..<4 where !(now.b("paused") && now.b("bars")) {
            if !now.b("bars") { empty().tap() }
            pause(0.5)
            if !now.b("paused"), let p = now.buttons["再生・一時停止"] { point(p[0], p[1]).tap() }
            pause(0.8)
        }
        if !FlowTests.twice { see("帯を出して、まん中のボタンで止める", 4) { $0.b("paused") && $0.b("bars") } }
    }

    private func resume() {
        press("再生・一時停止")
        see("まん中のボタンで、続きから流れる", 8) { !$0.b("paused") }
    }

    /// アプリに合図を送る。やり終えて、そのあとの様子が書き出されるまで待つ(quick なら待たない。回っている最中に、次の合図を送るため)
    private func tell(_ s: String, quick: Bool = false) {
        try? s.write(toFile: cmd, atomically: true, encoding: .utf8)
        let end = Date().addingTimeInterval(20)
        while Date() < end, FileManager.default.fileExists(atPath: cmd) { pause(0.1) }
        let n = now.i("n") + (quick ? 0 : 2)
        while Date() < end, now.i("n") < n { pause(0.1) }
        if Date() >= end {
            log("× 合図が届かない: " + s)
            XCTFail("合図が届かない: " + s)
        }
    }

    /// 端末を持ち替える(アプリに知らせが届くまで待つ)
    private func grip(_ name: String, _ o: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = o
        see(name) { $0.i("held") == o.rawValue }
    }

    /// 2秒のあいだ、ずっとそのままか
    private func stays(_ name: String, _ ok: (Now) -> Bool) {
        let from = Date()
        let n = now.i("n") + 5
        var good = true
        while good, now.i("n") < n || Date().timeIntervalSince(from) < 2, Date().timeIntervalSince(from) < 20 {
            pause(0.15)
            good = ok(now)
        }
        see(name, 1) { good && $0.i("n") >= n }
    }

    // MARK: 確かめること

    func test1Home() {
        start([:])
        see("ホームが出る", 40) { $0.buttons["YouTubeを開く"] != nil }
        pause(1.5)
        shot("home")
        see("ホームで台本の間違いが無い", 1) { ($0.p["errs"] as? [Any])?.isEmpty == true }
        if !FlowTests.phone {
            XCUIDevice.shared.orientation = .landscapeLeft
            pause(2.5)
            shot("home-wide")
            XCUIDevice.shared.orientation = .portrait
            pause(1)
        }
    }

    func test2Netflix() {
        start(["FUTA_FAKE": "1", "FUTA_OPEN": "https://www.netflix.com/watch/81000001"])
        guard see("Netflix の形のページで、自動で開いて字幕が2つ出る", 60, { $0.ready }) else { return }
        if FlowTests.phone { see("横向きになり、帯が消える") { $0.wide && $0.on("watching") } }
        see("画面いっぱいに広がる") { v in
            let f = v.o["web"] as? [Double] ?? []
            return f.count == 4 && f[0] == 0 && f[1] == 0 && f[2] == v.o["w"] as? Double && f[3] == v.o["h"] as? Double
        }
        fits("ボタンや字の大きさが、画面に合っている")
        see("英語と日本語が並ぶ") { $0.both }
        see("サイトの字幕は隠れている") { $0.b("hideSite") }
        shot("nf-1")
        flow("nf")
        // ここからは、止めたまま。日本語を隠して、押すと出す
        press("英だけ")
        see("日本語が隠れる") { !$0.s("A").isEmpty && $0.s("B").isEmpty }
        shot("nf-hide")
        press("日本語を見る")
        see("押すと、日本語が出る") { $0.both }
        press("次の文")
        see("次の文では、また隠れる") { !$0.s("A").isEmpty && $0.s("B").isEmpty }
        press("英＋日")
        see("2つ出る形に戻る") { $0.both }
        // 設定・一覧
        settings("特大", "nf-set")
        let size = now.n("size")
        press("特大")
        see("字が大きくなる") { $0.n("size") > size * 1.2 }
        shot("nf-big")
        press("中")
        press("閉じる")
        see("設定が閉じる") { $0.s("panel").isEmpty }
        hold()
        press("字幕の一覧")
        see("一覧が開く") { $0.s("panel") == "字幕の一覧" }
        see("動画は一覧のとなりに、かくれずに全部見える") { v in
            guard let b = v.p["vr"] as? [Double], let p = v.p["pr"] as? [Double], b.count == 4, p.count == 2 else { return false }
            return b[0] >= -2 && b[1] >= -2 && b[2] - b[0] > v.n("iw") * 0.4 && (p[0] > 10 ? b[2] <= p[0] + 2 : b[3] <= p[1] + 2)
        }
        log("向き \(now.n("ori"))・安全な余白 \(now.o["insets"] ?? "")")
        pause(0.8)
        shot("nf-list")
        // 見出しの下に隠れている行もあるので、画面のまん中にいちばん近い行を選ぶ
        let mid = now.n("ih") * 0.55
        if let row = now.buttons.filter({ $0.key.count > 22 }).min(by: { abs($0.value[1] - mid) < abs($1.value[1] - mid) })?.key {
            press(row)
            see("一覧の行を押すと、その場面から流れる") { !$0.b("paused") && row.hasPrefix(String($0.s("A").prefix(12))) }
        }
        press("閉じる")
        see("一覧が閉じる") { $0.s("panel").isEmpty }
        see("閉じると、動画は画面いっぱいに戻る") { (($0.p["vr"] as? [Double]) ?? [0, 0, 0, 0])[2] >= $0.n("iw") - 2 }
        see("ページは拡大も移動もしていない") { v in
            let f = v.o["web"] as? [Double] ?? []
            return f.count == 4 && abs(v.n("zoom") * v.n("iw") / max(f[2], 1) - 1) < 0.02
        }
        if !FlowTests.phone {
            XCUIDevice.shared.orientation = .landscapeLeft
            pause(3)
            see("iPad のよこ向きでも出る") { $0.ready && $0.wide }
            fits("よこ向きでも、大きさが合っている")
            shot("nf-wide")
            XCUIDevice.shared.orientation = .portrait
            pause(3)
            see("iPad のたて向きでも出る") { $0.ready && !$0.wide }
            fits("たて向きに戻しても、大きさが合っている")
        }
        hold()
        press("戻る")
        see("戻ると、字幕の画面が閉じて帯が出る") { !$0.b("ui") && !$0.on("watching") }
        see("台本の間違いが無い", 1) { ($0.p["errs"] as? [Any])?.isEmpty == true }
    }

    /// どのサービスでも同じ、指の動き。終わりは「止めたまま・帯が出たまま」
    private func flow(_ name: String) {
        // もう一度
        fresh()
        var m = now.mark
        press("もう一度")
        see("もう一度: 文の頭から", 6) { $0.did("loop", "1回", m) }
        pause(0.8)
        m = now.mark
        press("ゆっくり")
        see("ゆっくり: その文だけ、ゆっくり", 6) { $0.did("loop", "ゆっくり", m) && $0.did("rate", "0.7", m) }
        shot(name + "-slow")
        see("その文が終わると、もとの速さに戻る", 25) { $0.s("loop").isEmpty && $0.n("rate") == 1 }
        // 長く押すと、くり返す
        if let p = now.buttons["もう一度"] {
            point(p[0], p[1]).press(forDuration: 0.9)
            see("長く押すと、同じ文をくり返す", 6) { $0.s("loop") == "くり返し" }
            pause(4)
            see("指を離したあとも、くり返したまま", 1) { $0.s("loop") == "くり返し" }
            press("もう一度")
            see("もう1回押すと、やめる", 6) { $0.s("loop").isEmpty }
        }
        // 単語
        fresh()
        guard let w = now.words.max(by: { ($0[0] as? String ?? "").count < ($1[0] as? String ?? "").count }), let text = w[0] as? String else {
            log("× 単語が無い")
            return XCTFail("単語が無い")
        }
        point((w[1] as? NSNumber)?.doubleValue ?? 0, (w[2] as? NSNumber)?.doubleValue ?? 0).tap()
        // 場所を読んでから押すまでに字幕が替わることがある。そのときは、いま出ている行の単語の意味が出ていればよい
        see("単語を押すと、止まって意味が出る", 16) { n in
            n.b("paused") && ([text] + n.words.compactMap { $0[0] as? String }).contains { $0.count > 2 && n.s("card").contains($0) }
        }
        see("この場面での意味が出る", 12) { $0.s("card").contains("分かる") }
        shot(name + "-word")
        press("閉じる")
        see("閉じると、続きから流れる", 8) { !$0.b("paused") && $0.s("card").isEmpty }
        // 少し長めに押しても同じ(離したあとに click が遅れて届き、開いたカードが消えることがあった)
        fresh()
        if let w = now.words.max(by: { ($0[0] as? String ?? "").count < ($1[0] as? String ?? "").count }) {
            point((w[1] as? NSNumber)?.doubleValue ?? 0, (w[2] as? NSNumber)?.doubleValue ?? 0).press(forDuration: 0.8)
            see("単語を長めに押しても、意味が出る", 10) { $0.b("paused") && !$0.s("card").isEmpty }
            pause(4)
            see("長めに押して離したあとも、意味は出たまま", 1) { $0.b("paused") && !$0.s("card").isEmpty }
            press("閉じる")
            see("閉じると、また流れる", 8) { !$0.b("paused") && $0.s("card").isEmpty }
        }
        // 1回押すと帯が出る。流れているあいだは、しばらくすると消える
        m = now.mark
        empty().tap()
        see("空いた所を1回押すと、帯が出る", 6) { $0.did("bars", "true", m) }
        see("しばらくすると、帯が消える", 18) { !$0.b("bars") }
        // 2回つづけて押すと、10秒とぶ
        if FlowTests.twice {
            m = now.mark
            point(now.n("iw") * 0.8, now.n("ih") * 0.3).doubleTap()
            see("右を2回押すと、10秒進む", 6) { $0.did("hop", "＋10秒", m) }
        } else { log("△ 2回押しは、iOS 27 の台で確かめる") }
        // 位置の棒
        hold()
        shot(name + "-bars")
        if let s = now.p["seek"] as? [Double] {
            point(s[0] + s[2] * 0.2, s[1]).press(forDuration: 0.1, thenDragTo: point(s[0] + s[2] * 0.5, s[1]))
            see("棒を引くと、その場所へ移る", 8) { abs($0.n("t") / max($0.n("dur"), 1) - 0.48) < 0.06 }
        }
        press("次の文")
        see("止めたまま次の文へ送っても、2つ並ぶ") { $0.both && $0.b("paused") }
        // 流して、また止める
        resume()
        see("移った先でも、2つ並んで流れる") { $0.both && !$0.b("paused") }
        hold()
        press("次の文")
        see("次の文で止まっている") { $0.both && $0.b("paused") }
    }

    func test3Prime() {
        start(["FUTA_FAKE": "1", "FUTA_USED": "prime", "FUTA_OPEN": "https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/"])
        if FlowTests.phone { see("見たことのあるサービスは、はじめから横向き", 30) { $0.wide && !$0.on("watching") } }
        see("作品のページが出る", 40) { $0.s("body").contains("作品のページ") }
        shot("pv-page")
        // 再生ボタンは、サイトのボタン(左上にある)
        app.webViews.buttons["再生"].firstMatch.tap()
        guard see("プライムの形のページで、自動で開いて字幕が2つ出る", 40, { $0.ready }) else { return }
        fits("ボタンや字の大きさが、画面に合っている")
        see("英語と日本語が並ぶ") { $0.both }
        shot("pv-1")
        flow("pv")
        press("戻る")
        see("戻ると閉じる") { !$0.b("ui") && !$0.on("watching") }
    }

    /// 端末の都合でページの中身が止められたあと(長く裏に置いたときなど)。見ていた所から、ひとりでに開き直す
    func test6Fukki() {
        for (name, url) in [("プライム", "https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?autoplay=1&t=120"), ("Netflix", "https://www.netflix.com/watch/81000001")] {
            start(["FUTA_FAKE": "1", "FUTA_USED": "prime", "FUTA_OPEN": url])
            guard see("\(name): 字幕が2つ出る", 60, { $0.ready && $0.full }) else { continue }
            if name == "プライム" { see("続きからの住所で、その場所から始まる") { $0.n("t") > 118 } }
            // どこまで見たかは15秒ごとに覚える。20秒を過ぎてから止める
            see("\(name): しばらく見る", 60) { $0.n("t") > (name == "プライム" ? 145 : 45) }
            let (t, pid) = (now.n("t"), now.i("pid"))
            tell("drop", quick: true)
            // 遅い台では、新しい中身が立ち上がるまでに20秒ほどかかる。替わる前の様子を見てしまわないように、中身の番号も確かめる
            see("\(name): 止められても、見ていた所からひとりでに開き直す", 90) { v in
                guard v.i("pid") > 0, v.i("pid") != pid, v.ready, v.full else { return false }
                return v.n("t") > t - 20 && v.n("t") < t + 40
            }
            log("・読み込みの動き:\n    " + (now.o["loads"] as? [String] ?? []).suffix(12).joined(separator: "\n    ") + "\n    記録: \(now.o["logs"] ?? "")")
            shot("fukki-\(name == "Netflix" ? "nf" : "pv")")
        }
        // 開ききる前に止められたとき(読み直すだけだと、真っ白のままになる)
        start(["FUTA_FAKE": "1", "FUTA_USED": "prime", "FUTA_OPEN": "https://www.netflix.com/watch/81000001"])
        guard see("Netflix: 開いている途中", 60, { $0.i("pid") > 0 && $0.on("atSite") }) else { return }
        let (pid, early) = (now.i("pid"), !now.ready)
        tell("drop", quick: true)
        see("開ききる前に止められても、ひとりでに開き直す(字幕が出る前に止めた: \(early))", 90) { $0.i("pid") > 0 && $0.i("pid") != pid && $0.ready && $0.full }
        log("・読み込みの動き:\n    " + (now.o["loads"] as? [String] ?? []).suffix(12).joined(separator: "\n    "))
    }

    /// 指の知らせが、ページへどう届くかの記録(形を少しずつ変えた場所を、2回押し・1回押しする)
    func test0Yubi() {
        start(["FUTA_PAGE": "test/yubi.html"])
        let end = Date().addingTimeInterval(30)
        while Date() < end, now.p["r"] == nil { pause(0.3) }
        guard let r = now.p["r"] as? [String: Any], let at = r["at"] as? [[Double]] else { return XCTFail("試し用のページが出ない") }
        let w = app.windows.firstMatch.coordinate(withNormalizedOffset: .zero)
        for p in at {
            w.withOffset(CGVector(dx: p[0], dy: p[1])).doubleTap()
            pause(1)
            w.withOffset(CGVector(dx: p[0], dy: p[1])).tap()
            pause(1)
        }
        pause(1)
        log("・指の知らせ")
        for x in (now.p["r"] as? [String: Any])?["log"] as? [String] ?? [] { log("    " + x) }
    }

    /// 縮めて表示されるページ(Netflix・プライムのパソコン用ページと同じ)で、字幕が消えたあとに、前の字の切れ端が残らないか。写真の点を数えて確かめる
    func test7Nokori() {
        for page in ["nokori", "nokori-old"] where FileManager.default.fileExists(atPath: FlowTests.root + "/test/\(page).html") {
            start(["FUTA_PAGE": "test/\(page).html"])
            pause(1)
            XCUIDevice.shared.orientation = .landscapeLeft
            for step in 1...5 {
                let end = Date().addingTimeInterval(60)
                var r: [String: Any] = [:]
                while Date() < end {
                    r = now.p["r"] as? [String: Any] ?? [:]
                    if r["step"] as? Int == step { break }
                    pause(0.3)
                }
                pause(0.6)
                guard r["step"] as? Int == step, let iw = r["iw"] as? Double, let p = Photo(XCUIScreen.main.screenshot().image.cgImage, wide: true) else {
                    log("× 描き残し \(page) \(step): 場面が出ない \(now.o)")
                    XCTFail("描き残しの場面が出ない")
                    break
                }
                shot("\(page)-\(step)")
                let k = Double(p.w) / iw
                var bad: [String] = []
                for a in r["dark"] as? [[Double]] ?? [] {
                    let rows = p.rows(a, k) { $0.max()! > 40 }
                    if !rows.isEmpty { bad.append("黒いはずの所に、明るい点のある行: \(rows.prefix(8))") }
                }
                for a in r["flat"] as? [[Double]] ?? [] {
                    let c = p.rgb(Int(a[0] * k) + 1, Int(a[1] * k) + 1)
                    let rows = p.rows(a, k) { v in zip(v, c).contains { abs($0 - $1) > 30 } }
                    if c.max()! < 120 { bad.append("ボタンが光っていない \(c)") }
                    if !rows.isEmpty { bad.append("1色のはずのボタンに、違う色の行: \(rows.prefix(8))") }
                }
                let name = "描き残し \(page) \(step)(\(r["name"] ?? "")・縮み \(r["scale"] ?? ""))"
                log("\(bad.isEmpty ? "○" : "×") \(name)")
                for b in bad { log("    " + b) }
                if page == "nokori" { XCTAssert(bad.isEmpty, name + bad.joined(separator: "\n")) }
                if step < 5 { app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap() }
            }
            app.terminate()
        }
        XCUIDevice.shared.orientation = .portrait
    }

    /// 画面の写真。横向きのときは、起こしてから位置を数える(もとの写真は、いつもたて長のまま届く)
    private struct Photo {
        let w: Int
        let h: Int
        private let raw: Int
        private let turned: Bool
        private let d: [UInt8]

        init?(_ image: CGImage?, wide: Bool) {
            guard let g = image,
                  let c = CGContext(data: nil, width: g.width, height: g.height, bitsPerComponent: 8, bytesPerRow: g.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            c.draw(g, in: CGRect(x: 0, y: 0, width: g.width, height: g.height))
            guard let m = c.data else { return nil }
            d = Array(UnsafeRawBufferPointer(start: m, count: g.width * g.height * 4))
            raw = g.width
            turned = wide && g.width < g.height
            w = turned ? g.height : g.width
            h = turned ? g.width : g.height
        }

        func rgb(_ x: Int, _ y: Int) -> [Int] {
            let i = (turned ? x * raw + (raw - 1 - y) : y * raw + x) * 4
            return i >= 0 && i + 2 < d.count ? [Int(d[i]), Int(d[i + 1]), Int(d[i + 2])] : [0, 0, 0]
        }

        /// 四角(ページの px)の中で、条件に合う点のある行
        func rows(_ a: [Double], _ k: Double, _ hit: ([Int]) -> Bool) -> [Int] {
            let x = Int(a[0] * k) + 1 ..< min(w, Int(a[2] * k))
            return (Int(a[1] * k) + 1 ..< min(h, Int(a[3] * k))).filter { y in x.contains { hit(rgb($0, y)) } }
        }
    }

    /// 部品だけの試験(パソコンで回しているのと同じ物)を、iPhone の中で回す
    func test4Parts() {
        for p in ["core", "ui"] {
            start(["FUTA_PAGE": "test/\(p).html"])
            let end = Date().addingTimeInterval(120)
            while Date() < end, now.p["r"] == nil { pause(0.5) }
            let r = now.p["r"] as? [String: Any]
            let bad = r?["fail"] as? [String] ?? ["結果が出ない: \(now.o)"]
            log("\(bad.isEmpty ? "○" : "×") 部品の試験 \(p): \(r?["pass"] ?? 0) 合格 \(r?["error"] ?? "")")
            for b in bad { log("    " + b) }
            XCTAssert(bad.isEmpty, p + ": " + bad.joined(separator: "\n"))
            app.terminate()
        }
    }

    /// 本物の YouTube(ログインなし)。機械だと見分けられて止められたら、そこでやめる
    func test5YouTube() throws {
        start(["FUTA_OPEN": "https://m.youtube.com/watch?v=" + (ProcessInfo.processInfo.environment["FUTA_YT"] ?? "arj7oStGLkU")])
        let end = Date().addingTimeInterval(75)
        while Date() < end, !now.ready, !now.s("body").contains("bot ではない") { pause(0.5) }
        shot("yt-1")
        note("YouTube")
        if !now.ready {
            log("△ YouTube では字幕が2つ出なかった(ロボット確認で止められたときは、ここまで)")
            throw XCTSkip("YouTube で字幕がそろわなかった")
        }
        log("○ 本物の YouTube で、自動で開いて字幕が2つ出る")
        see("英語と日本語が並ぶ", 40) { $0.both }
        shot("yt-2")
        hold()
        shot("yt-bars")
        press("戻る")
        see("戻ると、ふつうのページに戻る") { !$0.b("ui") && !$0.on("watching") }
        pause(2)
        shot("yt-page")
    }

    /// 本物の Netflix とプライムの入口が、「アプリを入れて」にならずに開くか(ログインはしない)
    func test6Sites() {
        for (name, url) in [("netflix", "https://www.netflix.com/browse"), ("prime", "https://www.amazon.co.jp/gp/video/storefront")] {
            start(["FUTA_OPEN": url])
            pause(16)
            shot("site-" + name)
            note(name)
            if name == "netflix" { see("Netflix の画面で、動画を受け取る部品がある", 3) { $0.s("mse") == "function" } }
            app.terminate()
        }
    }

    /// だれのセリフか・やさしい英語・明るさを、本物の指で
    func test9Namae() {
        start(["FUTA_FAKE": "1", "FUTA_OPEN": "https://www.netflix.com/watch/81000001?who=1"])
        guard see("自動で開いて字幕が2つ出る", 60, { $0.ready }) else { return }
        guard see("セリフの左に、名前が付く", 40, { $0.s("A").hasPrefix("（") && !$0.names.isEmpty }) else { return }
        shot("na-1")
        // 名前を押す(帯がしまわれると字幕が下がるので、しまわれてから場所を読む)
        see("帯がひとりでにしまわれ、名前が出ている", 20) { !$0.b("bars") && !$0.names.isEmpty }
        pause(0.6)
        fresh()
        guard let n = now.names.first, n.count == 3 else { return XCTFail("名前が無い") }
        point((n[1] as? NSNumber)?.doubleValue ?? 0, (n[2] as? NSNumber)?.doubleValue ?? 0).tap()
        see("名前を押すと、止まって、どんな人かが出る", 8) { $0.b("paused") && ($0.s("card").contains("地図の読める姉") || $0.s("card").contains("ユイの弟")) }
        pause(0.8)
        shot("na-who")
        press("登場人物を見る")
        see("登場人物の一覧が開く") { $0.s("panel") == "登場人物" }
        pause(0.6)
        shot("na-cast")
        press("閉じる")
        see("閉じると、続きから流れる", 8) { !$0.b("paused") && $0.s("panel").isEmpty && $0.s("card").isEmpty }
        // やさしい英語
        hold()
        settings("中学くらい")
        press("中学くらい")
        press("閉じる")
        for _ in 0..<3 where !now.s("A").contains("Easy words") {
            press("次の文")
            pause(1)
        }
        see("やさしい英語に変わる", 20) { $0.s("A").contains("Easy words") && $0.both }
        shot("na-easy")
        press("もとのセリフを見る")
        see("「元」を押すと、もとのセリフが出る") { $0.s("card").hasPrefix("もとのセリフ") }
        shot("na-was")
        press("閉じる")
        // 明るさ
        if !now.b("bars") { empty().tap() }
        see("帯が出る") { $0.b("bars") }
        settings("ライト")
        press("ライト")
        see("設定が明るい色になる") { $0.b("day") }
        pause(0.4)
        shot("na-day")
        if now.wide {
            // 横に持つと、右の親指は画面の端(カメラの穴をよける余白)に来る
            let x = now.n("iw") * 0.97
            point(x, now.n("ih") * 0.86).press(forDuration: 0.05, thenDragTo: point(x, now.n("ih") * 0.4))
            see("設定は、右の端に指を置いても送れる", 6) { $0.n("down") > 40 }
        }
        press("閉じる")
        if let w = now.words.first {
            point((w[1] as? NSNumber)?.doubleValue ?? 0, (w[2] as? NSNumber)?.doubleValue ?? 0).tap()
            see("明るい色の、意味のカード", 8) { $0.s("card").contains("分かる") && $0.b("day") }
            shot("na-day-word")
            press("閉じる")
        }
        see("台本の間違いが無い", 1) { ($0.p["errs"] as? [Any])?.isEmpty == true }
    }

    /// 設定を開いて、その名前のボタンが見える所まで送る
    private func settings(_ label: String, _ photo: String = "") {
        press("設定")
        see("設定が開く") { $0.s("panel") == "設定" }
        pause(0.6)
        if !photo.isEmpty { shot(photo) }
        for _ in 0..<14 {
            if let p = now.buttons[label], p[1] < now.n("ih") * 0.9 { break }
            let x = now.n("iw") * (now.wide ? 0.75 : 0.5)
            // 離す前に止める。勢いがつくと、遅い台では目当ての所を通りすぎる
            point(x, now.n("ih") * 0.86).press(forDuration: 0.05, thenDragTo: point(x, now.n("ih") * 0.5), withVelocity: .slow, thenHoldForDuration: 0.3)
            pause(0.9)
        }
    }

    /// 向きと、そのあとの並び方。iPad は向きをこちらで決めないので、iPhone だけ
    func test8Muki() {
        guard FlowTests.phone else { return log("△ 向きの試験は、iPhone だけ") }
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        start([:])
        guard see("ホームが出る", 60, { $0.i("n") > 0 && !$0.on("atSite") }) else { return }
        grip("横に持つ", .landscapeLeft)
        see("ふだんは、持ったとおりに横に回る") { $0.wide && $0.t("step") == "free" }
        grip("縦に持つ", .portrait)
        see("縦にも戻る") { !$0.wide }

        // (a) 縦で開いて、見て、閉じる
        tell("open youtube")
        see("縦で YouTube が開き、帯は下", 30) { $0.s("body").contains("作りもの") && !$0.wide && $0.placed }
        calm("mukiA1")
        tell("watch 1")
        see("見始めると、横いっぱい") { $0.full && $0.t("step") == "wide" }
        calm("mukiA2")
        tell("watch 0")
        see("閉じると縦に戻り、帯は下、ページの枠も合っている") { !$0.wide && $0.placed }
        see("縦に持っているので、ふだんに戻る") { $0.t("step") == "free" }
        calm("mukiA3")

        // (g) 明るさ。この台はもともと明るいので、暗くしてから明るくする
        tell("look dark")
        see("暗くすると、まわりもページも暗い") { !$0.on("light") && $0.tone(0...0.1) && $0.s("body").contains("暗い") }
        tell("look light")
        see("明るくすると、まわりもページも明るい") { $0.on("light") && $0.tone(0.9...1) && $0.s("body").contains("明るい") }
        calm("mukiG1")

        // (c) 見ている間に持ち替える
        tell("watch 1")
        see("明るい設定でも、見ている間は黒") { $0.full && $0.a("tone").last == 0 }
        grip("見ながら、横に持つ", .landscapeLeft)
        see("横いっぱいのまま") { $0.full && $0.i("face") == 3 }
        grip("見ながら、縦に持つ", .portrait)
        stays("縦に持っても、横いっぱいのまま") { $0.full }
        calm("mukiC1")
        grip("見ながら、反対の横に持つ", .landscapeRight)
        see("反対の横でも、上下が合って横いっぱい") { $0.full && $0.i("face") == 4 }
        calm("mukiC2")
        tell("watch next")
        see("次の動画へ移っただけなら、横のまま「ふだん」へ") { $0.wide && $0.placed && $0.t("step") == "free" }
        tell("watch 1")
        stays("反対の横のまま見始めても、上下はひっくり返らない") { $0.i("face") == 4 }
        grip("横に持つ", .landscapeLeft)
        see("また横いっぱい") { $0.full && $0.i("face") == 3 }

        // (b) 横に持ったまま閉じる
        tell("watch 0")
        see("横に持ったまま閉じても、縦になる") { !$0.wide && $0.placed && $0.t("step") == "back" }
        stays("2秒たっても、縦のまま") { !$0.wide && $0.t("step") == "back" }
        calm("mukiB1")
        // 横に回りかけている所で閉じる
        tell("watch 1", quick: true)
        tell("watch 0")
        pause(2)
        see("回っている最中に閉じても、縦に落ち着く") { !$0.wide && $0.placed && $0.t("step") == "back" }
        grip("縦に持ち替える", .portrait)
        see("「ふだん」に戻る") { !$0.wide && $0.t("step") == "free" }
        grip("横に持つ", .landscapeLeft)
        see("横に回る") { $0.wide && $0.placed }
        rim("横向きの帯の字が、切れていない")
        calm("mukiB2")
        tell("look auto")

        // (d) 横に持ったままホームへ
        tell("home")
        see("横に持ったままホームへ戻っても、縦のホーム") { !$0.on("atSite") && !$0.wide && $0.near("web", [0, 0, $0.w, $0.h]) && $0.t("step") == "back" }
        stays("2秒たっても、縦のホームのまま") { !$0.wide }
        calm("mukiD1")
        grip("縦に持ち替える", .portrait)
        see("「ふだん」に戻る") { $0.t("step") == "free" }
        grip("横に持つ", .landscapeLeft)
        see("ホームも横になる") { !$0.on("atSite") && $0.wide && $0.near("web", [0, 0, $0.w, $0.h]) }
        calm("mukiD2")
        grip("縦に持つ", .portrait)

        // (e) 見ている間に、アプリを裏に回して戻す
        tell("open youtube")
        tell("watch 1")
        see("また見始める") { $0.full }
        XCUIDevice.shared.press(.home)
        for _ in 0..<40 where app.state == .runningForeground { pause(0.25) }
        pause(1)
        let n = now.i("n")
        app.activate()
        see("裏から戻っても、横いっぱいのまま", 30) { $0.i("n") > n + 3 && $0.full && $0.t("step") == "wide" }
        calm("mukiE1")
    }

    /// Netflix の形のページで、開く・戻る・もう一度開く、をくり返す。戻ったあとの帯とページの枠・もう一度開いたときの大きさを見る
    func test8Modoru() {
        guard FlowTests.phone else { return log("△ 戻る試験は、iPhone だけ") }
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let nf = "https://www.netflix.com/watch/81000001"
        start(["FUTA_FAKE": "1", "FUTA_OPEN": nf])
        for k in 1...3 {
            guard see("Netflix \(k)回目: 横いっぱいに、字幕が2つ出る", 60, { $0.ready && $0.full }) else { return }
            fits("Netflix \(k)回目: ボタンや字の大きさが、画面に合っている")
            snug("Netflix \(k)回目: ページが、ちょうど画面の幅に収まっている")
            if k == 1 {
                tell("look dark")
                see("アプリの側で変えた明るさが、開いたままの台本にも届く") { $0.s("look") == "dark" }
                tell("look auto")
                see("「自動」に戻したことも届く") { $0.s("look") == "auto" }
            }
            calm("mukiF\(k)")
            if k == 3 { break }
            if k == 2 { grip("横に持つ", .landscapeLeft) }
            hold()
            press("戻る")
            see("Netflix \(k)回目: 戻っても、帯とページの枠が合っている", 20) { !$0.b("ui") && $0.placed && $0.t("step") == "free" }
            if k == 2 {
                see("横に持っていれば、横のまま") { $0.wide && $0.placed }
                rim("Netflix の横向きでも、帯の字が切れていない")
            }
            calm("mukiF\(k)back")
            // 前のページから離れきるのを待つ(途中で開くと、サイトの「戻る」に取り消される)
            let end = Date().addingTimeInterval(20)
            while Date() < end, now.s("path").contains("/watch/") { pause(0.3) }
            tell("open netflix " + nf)
        }
        // 見ているまま、ほかのサービスを開く
        tell("open youtube")
        see("ほかのサービスに替えると、「見ている間」が残らない", 30) { $0.t("service") == "youtube" && $0.t("step") == "free" && $0.placed }
        calm("mukiF4")
    }

    /// 横向きの帯の絵や字が、ページの下に隠れて切れていないか(帯の右のふちに、地と違う色の点が無い)。回っている途中を撮ってしまうことがあるので、10秒まで撮り直す
    private func rim(_ name: String) {
        let end = Date().addingTimeInterval(10)
        var why = ""
        repeat {
            pause(0.5)
            let v = now
            let r = v.a("rail")
            guard v.i("face") == 3, r.count == 4, r[3] > r[2], let p = Photo(XCUIScreen.main.screenshot().image.cgImage, wide: true) else {
                why = "横向きの帯が無い"
                continue
            }
            let k = Double(p.w) / v.w
            let base = p.rgb(Int((r[2] - 3) * k), Int(4 * k))
            let ink = { (c: [Int]) in zip(c, base).contains { abs($0 - $1) > 40 } }
            let edge = p.rows([r[2] - 6, 0, r[2] - 1, r[3]], k, ink)
            let mid = p.rows([10, 0, r[2] - 10, r[3]], k, ink)
            let gray = v.a("tone").first ?? 0
            // 帯の色がちゃんと写っていて(回っている途中ではなく)、まん中に絵と字があり、ふちには無い
            if abs(Double(base[0]) - gray * 255) < 5, edge.isEmpty, mid.count > 60 {
                log("○ " + name)
                return
            }
            why = "ふちの行 \(edge.count) まん中の行 \(mid.count) 地 \(base) 帯 \(gray)"
        } while Date() < end
        log("× \(name) \(why)")
        XCTFail(name)
    }

    private func note(_ name: String) {
        let v = now
        log("・\(name): \(v.s("host"))\(v.s("path")) 「\(v.s("title"))」 幅\(v.n("iw")) 再生の部品 MediaSource=\(v.s("mse")) Managed=\(v.s("mms")) 鍵=\(v.s("wmk"))/\(v.s("eme")) 指\(v.n("touch")) \(v.s("plat"))\n    名乗り \(v.s("ua"))\n    様子 view=\(v.b("view")) ui=\(v.b("ui")) id=\(v.s("id")) a=\(v.s("a")) b=\(v.s("b")) t=\(v.n("t")) 失敗=\(v.s("why")) 間違い=\(v.p["errs"] ?? "")\n    文 \(v.s("body").prefix(300))")
    }
}
