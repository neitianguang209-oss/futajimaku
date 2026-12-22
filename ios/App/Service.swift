import UIKit
import WebKit

/// 開く3つのサービス
enum Service: String, CaseIterable {
    case youtube, netflix, prime

    var name: String {
        switch self {
        case .youtube: return "YouTube"
        case .netflix: return "Netflix"
        case .prime: return "プライム・ビデオ"
        }
    }

    var home: URL {
        switch self {
        case .youtube: return URL(string: "https://m.youtube.com/")!
        case .netflix: return URL(string: "https://www.netflix.com/browse")!
        // 「/gp/video/」ちょうどの住所は、純正アプリを入れるよう求める画面になる
        case .prime: return URL(string: Keep.shared.primeOther ? "https://www.primevideo.com/" : "https://www.amazon.co.jp/gp/video/storefront")!
        }
    }

    static func of(_ url: URL) -> Service? {
        guard url.scheme == "https", let h = url.host?.lowercased() else { return nil }
        let on = { (d: String) in h == d || h.hasSuffix("." + d) }
        if on("youtube.com") || h == "youtu.be" { return .youtube }
        if on("netflix.com") { return .netflix }
        if on("primevideo.com") || on("amazon.co.jp") || on("amazon.com") { return .prime }
        return nil
    }

    /// サイトの控えの持ち主か(消すときに使う)
    func owns(_ d: String) -> Bool {
        switch self {
        case .youtube: return ["youtube.com", "google.com", "google.co.jp", "ytimg.com", "googlevideo.com"].contains(d)
        case .netflix: return d.hasPrefix("netflix") || d.hasPrefix("nflx")
        case .prime: return d.hasPrefix("amazon.") || d.hasPrefix("primevideo.") || d == "media-amazon.com"
        }
    }

    /// iPhone で見やすい住所に直す(www の YouTube や短い住所は、スマホ用のページに)
    func fit(_ url: URL) -> URL {
        guard self == .youtube, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        if url.host == "youtu.be" {
            let id = url.lastPathComponent
            c.path = "/watch"
            c.queryItems = [URLQueryItem(name: "v", value: id)] + (c.queryItems ?? []).filter { $0.name == "t" }
        }
        if url.host != "m.youtube.com" { c.host = "m.youtube.com" }
        return c.url ?? url
    }

    /// Netflix とプライムは、パソコン用のページでないと「アプリを入れて」になる
    var desktop: Bool { self != .youtube }

    // MARK: - サイトを開く画面の設定

    private static var version: String {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return "Version/\(v.majorVersion).\(v.minorVersion)"
    }
    @MainActor static var phone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
    private static let macName = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) "

    @MainActor
    func web(_ frame: CGRect) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .default() // ログインは、この端末のこのアプリの中に残る
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.preferences.isElementFullscreenEnabled = true
        c.allowsPictureInPictureMediaPlayback = false // 小窓には、こちらの字幕が出ない
        // いつもの Safari と同じ画面を出してもらうための名乗り(中身は同じ WebKit)
        let tail = "\(Service.version) Safari/605.1.15"
        c.applicationNameForUserAgent = "\(Service.version) Mobile/15E148 Safari/604.1"
        c.defaultWebpagePreferences.preferredContentMode = desktop ? .desktop : .mobile
        var named = false
        if desktop, c.defaultWebpagePreferences.responds(to: NSSelectorFromString("_setApplicationNameForUserAgentWithModernCompatibility:")) {
            c.defaultWebpagePreferences.setValue(tail, forKey: "applicationNameForUserAgentWithModernCompatibility")
            named = true
        }
        // iPhone の Netflix は、動画を受け取る部品(MediaSource)が無いと再生が始まらない。iPad には初めからある
        if self == .netflix, Service.phone, c.preferences.responds(to: NSSelectorFromString("_setMediaSourceEnabled:")) {
            c.preferences.setValue(true, forKey: "mediaSourceEnabled")
        }
        let w = WKWebView(frame: frame, configuration: c)
        if desktop, !named { w.customUserAgent = Service.macName + tail }
        w.allowsBackForwardNavigationGestures = true
        w.allowsLinkPreview = false
        w.isOpaque = false
        w.backgroundColor = .black
        w.scrollView.backgroundColor = .black
        w.scrollView.contentInsetAdjustmentBehavior = .never
        #if SELFTEST
        w.isInspectable = true
        #endif
        return w
    }
}
