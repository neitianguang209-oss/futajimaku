import CryptoKit
import Foundation

/// サイトに差し込む台本。アプリに同梱の物と、あとから届いた物のうち、版の新しいほうを使う。
/// サイトの作りが変わったときの直しは、アプリを入れ直さなくてもここから届く
@MainActor
final class Scripts {
    static let shared = Scripts()
    /// アプリ本体の番号。台本が新しい受け口を必要とするときだけ上げる(2 = 明るさ・裏側への頼みごとを何でも通す・ホームから設定を書く)
    static let level = 2
    private static let from = "https://neitianguang209-oss.github.io/futajimaku/app/"

    struct Pack {
        var ver = ""
        var hook = ""
        var view = ""
        var home = ""
    }

    private(set) var pack = Pack()
    private let dir: URL
    private var last = Date.distantPast
    private var job: Task<Bool, Never>? // いま取り込んでいる仕事

    private init() {
        let fm = FileManager.default
        let base = (try? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? fm.temporaryDirectory
        dir = base.appendingPathComponent("script", isDirectory: true)
        let own = Scripts.read { name in Bundle.main.resourceURL.flatMap { try? Data(contentsOf: $0.appendingPathComponent(name)) } } ?? Pack()
        let d = dir
        let got = Scripts.read { name in try? Data(contentsOf: d.appendingPathComponent(name)) } ?? Pack()
        pack = got.ver > own.ver ? got : own
    }

    private struct Manifest: Decodable {
        let ver: String
        let need: Int
        let files: [String: String]
    }

    private static let names = ["hook.js", "view.js", "home.html"]

    /// 3つともそろい、中身が約束どおりのときだけ使う
    private static func make(_ m: Manifest, _ got: [String: Data]) -> Pack? {
        guard m.need <= level else { return nil }
        var t: [String: String] = [:]
        for n in names {
            guard let d = got[n], SHA256.hash(data: d).map({ String(format: "%02x", $0) }).joined() == m.files[n], let s = String(data: d, encoding: .utf8) else { return nil }
            t[n] = s
        }
        return Pack(ver: m.ver, hook: t["hook.js"]!, view: t["view.js"]!, home: t["home.html"]!)
    }

    private static func read(_ get: (String) -> Data?) -> Pack? {
        guard let d = get("manifest.json"), let m = try? JSONDecoder().decode(Manifest.self, from: d) else { return nil }
        return make(m, names.reduce(into: [:]) { $0[$1] = get($1) })
    }

    private func fetch(_ name: String, _ tag: String) async -> Data? {
        let r = URLRequest(url: URL(string: Scripts.from + name + "?v=" + tag)!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        guard let (d, res) = try? await URLSession.shared.data(for: r), (res as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return d
    }

    /// 新しい版があれば取り込む(次にページを開いたときから効く)。返すのは、いちばん新しい中身だと確かめられたか
    @discardableResult
    func refresh(force: Bool = false) async -> Bool {
        if let job { return await job.value } // ちょうど取り込んでいる途中なら、その結果を待つ
        if !force && Date().timeIntervalSince(last) < 900 { return false }
        let j = Task { await take() }
        job = j
        let ok = await j.value
        job = nil
        return ok
    }

    /// 新しい版が届くところなら、それを少しだけ待つ(長くても sec 秒)
    func soon(_ sec: Double) async {
        Task { await refresh() }
        let end = Date().addingTimeInterval(sec)
        repeat { try? await Task.sleep(nanoseconds: 100_000_000) } while job != nil && Date() < end
    }

    private func take() async -> Bool {
        guard let d = await fetch("manifest.json", String(Int(Date().timeIntervalSince1970 / 60))), let m = try? JSONDecoder().decode(Manifest.self, from: d) else { return false }
        last = Date()
        guard m.need <= Scripts.level, m.ver > pack.ver else { return m.need <= Scripts.level }
        var got: [String: Data] = [:]
        for n in Scripts.names { got[n] = await fetch(n, m.ver) }
        guard let p = Scripts.make(m, got) else {
            last = .distantPast // 配信のすき間で古い中身が返ったとき。次にまた試す
            return false
        }
        pack = p
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        for (n, x) in got { try? x.write(to: dir.appendingPathComponent(n), options: .atomic) }
        try? d.write(to: dir.appendingPathComponent("manifest.json"), options: .atomic)
        return true
    }
}
