import Foundation

struct Trouble: LocalizedError {
    let text: String
    init(_ s: String) { text = s }
    var errorDescription: String? { text }
}

/// 裏側(Supabase)とのやりとり。合言葉の鍵はここでだけ付け、サイトの画面には渡さない
enum Cloud {
    private static let base = "https://gzayrjlhruhvklsidraw.supabase.co"
    private static let open = "sb_publishable_-sNQxpwsU7JxhPF9S2vn5A_-CCTqQZL" // 公開してよいキー(これだけでは何も読めない)

    private static func post(_ path: String, _ body: [String: Any], _ head: [String: String], _ sec: TimeInterval) async throws -> Any {
        guard JSONSerialization.isValidJSONObject(body) else { throw Trouble("送れない形の頼みごとです") } // 確かめずに直そうとすると、アプリごと落ちる
        var r = URLRequest(url: URL(string: base + path)!, timeoutInterval: sec)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        r.setValue(open, forHTTPHeaderField: "apikey")
        for (k, v) in head { r.setValue(v, forHTTPHeaderField: k) }
        r.httpBody = try JSONSerialization.data(withJSONObject: body)
        let got: (Data, URLResponse)
        do { got = try await URLSession.shared.data(for: r) } catch { throw Trouble("つながりませんでした") }
        let (d, res) = got
        let j = (try? JSONSerialization.jsonObject(with: d, options: .fragmentsAllowed)) ?? NSNull()
        let o = j as? [String: Any]
        guard (res as? HTTPURLResponse)?.statusCode ?? 0 < 300 else {
            let m = (o?["error"] ?? o?["message"]) as? String ?? ""
            throw Trouble(m.contains("bad key") ? "合言葉が古くなっています。ホーム画面で入れ直してください" : m.isEmpty ? "いまはつながりません" : m)
        }
        return j
    }

    private static func key() throws -> String {
        let k = Keep.shared.key
        if k.isEmpty { throw Trouble("ホーム画面で合言葉を1回入れると使えます") }
        return k
    }

    static func rpc(_ action: String, _ args: [String: Any]) async throws -> Any {
        try await post("/rest/v1/rpc/futa_api", ["p_key": key(), "p_action": action, "p_args": args], ["authorization": "Bearer " + open], 15)
    }

    /// 説明・訳など。待つ長さは、頼む側が wait(秒)で決められる
    static func ai(_ body: [String: Any]) async throws -> Any {
        let sec = (body["wait"] as? NSNumber)?.doubleValue ?? (body["action"] as? String == "yaku" ? 90 : 18)
        return try await post("/functions/v1/futajimaku", body, ["x-futa-key": key()], min(max(sec, 5), 120))
    }

    /// 字幕ファイルを取る(サイトの画面からは取れなかったときだけ)。字幕の配信元だけに限る
    static func subtitle(_ s: String) async throws -> String {
        guard let u = URL(string: s), u.scheme == "https", let h = u.host?.lowercased(),
              ["nflxvideo.net", "nflxso.net", "nflxext.com", "pv-cdn.net", "media-amazon.com", "aiv-cdn.net"].contains(where: { h == $0 || h.hasSuffix("." + $0) })
        else { throw Trouble("取ってよい住所ではありません") }
        let (d, r) = try await URLSession.shared.data(for: URLRequest(url: u, timeoutInterval: 20))
        guard (r as? HTTPURLResponse)?.statusCode == 200, d.count < 12_000_000, let t = String(data: d, encoding: .utf8) else { throw Trouble("取れませんでした") }
        return t
    }
}

/// 「続きから」を、ほかの端末にも届ける(合言葉が入っているときだけ)
@MainActor
enum Sync {
    private static var wait: [String: Any]?
    private static var last = Date.distantPast

    static func watch(_ x: [String: Any]) {
        if let w = wait, w["video"] as? String != x["video"] as? String { push() }
        wait = x
        if Date().timeIntervalSince(last) > 60 { push() }
    }

    static func push() {
        guard let x = wait, !Keep.shared.key.isEmpty else { return }
        wait = nil
        last = Date()
        Task { _ = try? await Cloud.rpc("watch", x) }
    }
}

/// 動きの記録。端末に最近の分を残し、合言葉が入っていれば裏側にも送る(直すときに見る)
@MainActor
enum Log {
    static func add(_ kind: String, _ body: [String: Any]) {
        var x = body.merging(Build.card) { $1 }
        x["kind"] = kind
        guard JSONSerialization.isValidJSONObject(x) else { return }
        var keep = x
        keep["at"] = Date().timeIntervalSince1970
        Keep.shared.set(Array(([keep] + (Keep.shared.json("logs") as? [[String: Any]] ?? [])).prefix(12)), "logs")
        if !Keep.shared.key.isEmpty { Task { _ = try? await Cloud.rpc("log", x) } }
    }
}
