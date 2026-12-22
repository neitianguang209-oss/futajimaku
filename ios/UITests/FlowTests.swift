import UIKit
import XCTest

/// クラウドの iPhone・iPad で、本物の指の動きをまねて確かめる。
/// 画面の様子は、アプリ(Demo.swift)が書き出す state.json を読む。結果は ios/out/<phone|pad>/ に置く
final class FlowTests: XCTestCase {
    private static let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path
    private static var phone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
    private static var out: String { root + "/ios/out/" + (phone ? "phone" : "pad") }
    private var file: String { FlowTests.out + "/state.json" }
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
        try? FileManager.default.removeItem(atPath: file)
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
        app.launchEnvironment = env.merging(["FUTA_ROOT": FlowTests.root, "FUTA_STATE": file]) { a, _ in a }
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
        var calls: [[Any]] { o["calls"] as? [[Any]] ?? [] }
        func called(_ name: String) -> Int { calls.filter { $0.first as? String == name }.count }
        /// 2つの字幕がそろって出ている
        var ready: Bool { b("ui") && !s("a").isEmpty && !s("b").isEmpty }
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
        log("× " + name + "\n    " + d.prefix(2600))
        shot("fail-" + String(name.prefix(20)))
        XCTFail(name)
        return false
    }

    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: FlowTests.out + "/" + name.replacingOccurrences(of: "/", with: "_") + ".png"))
    }

    /// ページの中の位置(px)を、画面の位置に直して押す
    private func point(_ x: Double, _ y: Double) -> XCUICoordinate {
        let v = now
        let f = v.o["web"] as? [Double] ?? [0, 0, 1, 1]
        let k = f[2] / max(v.n("iw"), 1)
        return app.windows.firstMatch.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: f[0] + x * k, dy: f[1] + y * k))
    }

    private func press(_ label: String) {
        guard let p = (now.p["btn"] as? [String: [Double]])?[label] else {
            log("× ボタンが無い: " + label)
            return XCTFail("ボタンが無い: " + label)
        }
        point(p[0], p[1]).tap()
    }

    private func press(word: String) {
        for w in now.p["w"] as? [[Any]] ?? [] where w[0] as? String == word {
            return point((w[1] as? NSNumber)?.doubleValue ?? 0, (w[2] as? NSNumber)?.doubleValue ?? 0).tap()
        }
        log("× 単語が無い: " + word)
        XCTFail("単語が無い: " + word)
    }

    /// 画面のまん中(字幕やボタンの無い所)。帯を出し入れする
    private func empty() -> XCUICoordinate { point(now.n("iw") * 0.5, now.n("ih") * 0.2) }

    private func bars(_ on: Bool) {
        if now.b("bars") != on { empty().tap() }
        see(on ? "まん中を押すと、帯が出る" : "帯が消える", 6) { $0.b("bars") == on }
    }

    // MARK: 確かめること

    func test1Home() {
        start([:])
        see("ホームが出る", 40) { $0.s("body").contains("作品") || ($0.p["btn"] as? [String: Any])?["YouTubeを開く"] != nil }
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
        if FlowTests.phone {
            see("横向きになり、帯が消える") { $0.wide && $0.on("watching") }
            see("画面いっぱいに広がる") { v in
                let f = v.o["web"] as? [Double] ?? []
                return f.count == 4 && f[0] == 0 && f[1] == 0 && f[2] == v.o["w"] as? Double
            }
        }
        see("英語と日本語が並ぶ") { !$0.s("A").isEmpty && !$0.s("B").isEmpty }
        see("サイトの字幕は隠れている") { $0.b("hideSite") }
        shot("nf-1")
        flow("nf")
        // 日本語を隠して、押すと出す
        bars(true)
        shot("nf-bars")
        press("英だけ")
        see("日本語が隠れる") { !$0.s("A").isEmpty && $0.s("B").isEmpty }
        shot("nf-hide")
        press("日本語を見る")
        see("押すと、日本語が出る", 4) { !$0.s("B").isEmpty }
        see("次の文では、また隠れる") { !$0.s("A").isEmpty && $0.s("B").isEmpty }
        bars(true)
        press("英＋日")
        see("2つ出る形に戻る") { !$0.s("A").isEmpty && !$0.s("B").isEmpty }
        // 設定・一覧
        bars(true)
        press("設定")
        see("設定が開く") { $0.s("panel") == "設定" }
        pause(0.6)
        shot("nf-set")
        let size = now.n("size")
        press("特大")
        see("字が大きくなる") { $0.n("size") > size * 1.2 }
        press("中")
        press("閉じる")
        see("設定が閉じる") { $0.s("panel").isEmpty }
        bars(true)
        press("字幕の一覧")
        see("一覧が開く") { $0.s("panel") == "字幕の一覧" }
        pause(0.8)
        shot("nf-list")
        press("閉じる")
        see("一覧が閉じる") { $0.s("panel").isEmpty }
        see("ページは拡大も移動もしていない") { abs($0.n("zoom") - 1) < 0.01 || !FlowTests.phone }
        if !FlowTests.phone {
            XCUIDevice.shared.orientation = .portrait
            pause(3)
            see("iPad のたて向きでも出る") { $0.ready && !$0.wide }
            shot("nf-tall")
            XCUIDevice.shared.orientation = .landscapeLeft
            pause(3)
            see("iPad のよこ向きでも出る") { $0.ready && $0.wide }
            shot("nf-wide")
            XCUIDevice.shared.orientation = .portrait
            pause(2)
        }
        bars(true)
        press("戻る")
        see("戻ると、字幕の画面が閉じて帯が出る") { !$0.b("ui") && !$0.on("watching") }
        see("台本の間違いが無い", 1) { ($0.p["errs"] as? [Any])?.isEmpty == true }
    }

    /// どのサービスでも同じ、指の動き
    private func flow(_ name: String) {
        // もう一度
        let before = now.called("seek")
        press("もう一度")
        see("もう一度: 文の頭へ戻る", 4) { $0.called("seek") > before && $0.s("loop") == "1回" }
        pause(1.1)
        press("もう一度")
        see("続けて押すと、ゆっくり", 4) { $0.s("loop") == "ゆっくり" && abs($0.n("rate") - 0.7) < 0.01 }
        shot(name + "-slow")
        see("その文が終わると、もとの速さに戻る") { $0.s("loop").isEmpty && $0.n("rate") == 1 }
        // 長く押すと、くり返す
        if let p = (now.p["btn"] as? [String: [Double]])?["もう一度"] {
            point(p[0], p[1]).press(forDuration: 0.9)
            see("長く押すと、同じ文をくり返す", 4) { $0.s("loop") == "くり返し" }
            pause(1)
            press("もう一度")
            see("もう1回押すと、やめる", 4) { $0.s("loop").isEmpty }
        }
        // 単語
        see("「figure」の文が来る", 45) { ($0.p["w"] as? [[Any]])?.contains { $0[0] as? String == "figure" } == true }
        press(word: "figure")
        see("単語を押すと、止まって意味が出る", 6) { $0.b("paused") && $0.s("card").contains("figure") }
        see("この場面での意味が出る", 6) { $0.s("card").contains("分かる") }
        shot(name + "-word")
        press("閉じる")
        see("閉じると、続きから流れる", 5) { !$0.b("paused") && $0.s("card").isEmpty }
        // 2回つづけて押すと、前の文・次の文
        let t = now.n("t")
        point(now.n("iw") * 0.8, now.n("ih") * 0.3).doubleTap()
        see("右を2回押すと、次の文へ", 4) { $0.s("toast") == "次の文" || $0.n("t") > t + 1.5 }
        // 位置の棒
        bars(true)
        if let s = now.p["seek"] as? [Double] {
            point(s[0] + s[2] * 0.2, s[1]).press(forDuration: 0.1, thenDragTo: point(s[0] + s[2] * 0.5, s[1]))
            see("棒を引くと、その場所へ移る", 5) { abs($0.n("t") - 295) < 25 }
        }
        see("移った先でも、2つ並ぶ") { !$0.s("A").isEmpty && !$0.s("B").isEmpty }
    }

    func test3Prime() {
        start(["FUTA_FAKE": "1", "FUTA_USED": "prime", "FUTA_OPEN": "https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/"])
        if FlowTests.phone { see("見たことのあるサービスは、はじめから横向き", 30) { $0.wide && !$0.on("watching") } }
        see("作品のページが出る", 40) { $0.s("body").contains("作品のページ") }
        shot("pv-page")
        // 再生ボタンは、サイトのボタン(左上にある)
        app.webViews.buttons["再生"].firstMatch.tap()
        guard see("プライムの形のページで、自動で開いて字幕が2つ出る", 40, { $0.ready }) else { return }
        see("英語と日本語が並ぶ") { !$0.s("A").isEmpty && !$0.s("B").isEmpty }
        shot("pv-1")
        flow("pv")
        bars(true)
        press("戻る")
        see("戻ると閉じる") { !$0.b("ui") && !$0.on("watching") }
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
        while Date() < end, !now.ready { pause(0.5) }
        shot("yt-1")
        note("YouTube")
        if !now.ready {
            log("△ YouTube では字幕が2つ出なかった(ロボット確認で止められたときは、ここまで)")
            throw XCTSkip("YouTube で字幕がそろわなかった")
        }
        log("○ 本物の YouTube で、自動で開いて字幕が2つ出る")
        see("英語と日本語が並ぶ", 40) { !$0.s("A").isEmpty && !$0.s("B").isEmpty }
        shot("yt-2")
        bars(true)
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
            pause(22)
            shot("site-" + name)
            note(name)
            if name == "netflix" { see("Netflix の画面で、動画を受け取る部品がある", 3) { $0.s("mse") == "function" } }
            app.terminate()
        }
    }

    private func note(_ name: String) {
        let v = now
        log("・\(name): \(v.s("host"))\(v.s("path")) 「\(v.s("title"))」 幅\(v.n("iw")) 再生の部品 MediaSource=\(v.s("mse")) Managed=\(v.s("mms")) 鍵=\(v.s("wmk"))/\(v.s("eme")) 指\(v.n("touch")) \(v.s("plat"))\n    名乗り \(v.s("ua"))\n    様子 view=\(v.b("view")) ui=\(v.b("ui")) id=\(v.s("id")) a=\(v.s("a")) b=\(v.s("b")) t=\(v.n("t")) 失敗=\(v.s("why")) 間違い=\(v.p["errs"] ?? "")\n    文 \(v.s("body").prefix(300))")
    }
}
