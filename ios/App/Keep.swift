import Security
import UIKit

/// 画面の明るさ。auto は、iPhone の設定に合わせる
enum Look: String {
    case auto, light, dark

    var style: UIUserInterfaceStyle {
        switch self {
        case .auto: return .unspecified
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// この端末に覚えておくもの。設定と「続きから」はここに置き、合言葉の鍵だけは鍵専用の置き場(キーチェーン)に入れる
final class Keep {
    static let shared = Keep()
    private let d = UserDefaults.standard

    func json(_ k: String) -> Any? {
        guard let x = d.data(forKey: k) else { return nil }
        return try? JSONSerialization.jsonObject(with: x, options: .fragmentsAllowed)
    }

    /// 書けない形の物が来たら、前の中身を残したまま何もしない
    func set(_ v: Any, _ k: String) {
        guard JSONSerialization.isValidJSONObject(v), let x = try? JSONSerialization.data(withJSONObject: v), x.count < 400_000 else { return }
        d.set(x, forKey: k)
    }

    /// このアプリで見たことのあるサービスか
    func used(_ s: Service) -> Bool { d.bool(forKey: "used." + s.rawValue) }
    func use(_ s: Service) { d.set(true, forKey: "used." + s.rawValue) }

    var primeOther: Bool {
        get { d.bool(forKey: "primeOther") }
        set { d.set(newValue, forKey: "primeOther") }
    }

    var look: Look {
        get { d.string(forKey: "look").flatMap { Look(rawValue: $0) } ?? .auto }
        set { d.set(newValue.rawValue, forKey: "look") }
    }

    // MARK: 続きから

    var watch: [[String: Any]] { json("watch") as? [[String: Any]] ?? [] }

    func seen(_ x: [String: Any]) {
        guard let s = x["service"] as? String, let v = x["video"] as? String, !v.isEmpty, JSONSerialization.isValidJSONObject(x) else { return }
        var item = x
        item["at"] = Date().timeIntervalSince1970
        let rest = watch.filter { !($0["service"] as? String == s && $0["video"] as? String == v) }
        set(Array(([item] + rest).prefix(60)), "watch")
    }

    func unsee(_ s: String, _ v: String) {
        set(watch.filter { !($0["service"] as? String == s && $0["video"] as? String == v) }, "watch")
    }

    // MARK: 合言葉の鍵

    private let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "futajimaku", kSecAttrAccount as String: "key"]
    private var cache: String?

    var key: String {
        get {
            if let cache { return cache }
            var out: AnyObject?
            let ok = SecItemCopyMatching(q.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &out) == errSecSuccess
            let v = ok ? (out as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? "" : ""
            cache = v
            return v
        }
        set {
            cache = newValue
            SecItemDelete(q as CFDictionary)
            if newValue.isEmpty { return }
            SecItemAdd(q.merging([kSecValueData as String: Data(newValue.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]) { $1 } as CFDictionary, nil)
        }
    }
}
