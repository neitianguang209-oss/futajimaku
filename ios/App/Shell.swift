import UIKit
import WebKit

/// 全体の入れ物。ホームと、いま開いているサービスの画面を重ねて持ち、向きと帯の出し入れを受け持つ
final class Shell: UIViewController {
    private(set) var home: HomeView!
    private(set) var site: SiteView?
    private let rail = Rail()
    private let bar = UIProgressView(progressViewStyle: .bar)
    private let retry = UIButton(type: .system)
    /// 字幕の画面が開いているか(開いている間は横向き・帯なし)
    private(set) var watching = false
    var atSite: Bool { site != nil && home.web.isHidden }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "LaunchBG")
        home = HomeView(self)
        view.addSubview(home.web)
        rail.isHidden = true
        rail.onTap = { [weak self] i in self?.tapped(i) }
        view.addSubview(rail)
        bar.isHidden = true
        bar.trackTintColor = .clear
        bar.progressTintColor = UIColor(red: 1, green: 0.75, blue: 0.3, alpha: 1)
        view.addSubview(bar)
        var c = UIButton.Configuration.filled()
        c.title = "もう一度ためす"
        c.subtitle = "つながりませんでした"
        c.titleAlignment = .center
        c.baseBackgroundColor = .white
        c.baseForegroundColor = .black
        c.cornerStyle = .large
        c.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 26, bottom: 14, trailing: 26)
        retry.configuration = c
        retry.addAction(UIAction { [weak self] _ in
            self?.retry.isHidden = true
            self?.site?.again()
        }, for: .touchUpInside)
        retry.isHidden = true
        view.addSubview(retry)
    }

    // MARK: 向き

    /// 字幕の画面が、いま目の前に出ているか(ホームの裏で開いただけのときは、向きを変えない)
    private var wide: Bool { watching && atSite }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        if !Service.phone { return .all }
        return wide ? .landscape : .allButUpsideDown
    }
    override var prefersStatusBarHidden: Bool { wide }
    override var prefersHomeIndicatorAutoHidden: Bool { wide }
    override var preferredStatusBarStyle: UIStatusBarStyle { atSite ? .lightContent : .default }

    private func turn(_ want: UIInterfaceOrientationMask) {
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfSupportedInterfaceOrientations()
        guard Service.phone, let scene = view.window?.windowScene else { return }
        let now: UIInterfaceOrientationMask = scene.interfaceOrientation.isLandscape ? .landscape : .portrait
        if want.intersection(now).isEmpty { scene.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { _ in } }
    }

    // MARK: 並べ方

    /// 上の空き。iPad の窓表示では、左上の窓ボタンの分も足す
    var top: CGFloat {
        let t = view.safeAreaInsets.top
        if #available(iOS 26, *), !Service.phone { return max(t, view.edgeInsets(for: .safeArea(cornerAdaptation: .vertical)).top) }
        return t
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let b = view.bounds
        let s = view.safeAreaInsets
        home.web.frame = b
        guard let site else { return }
        if watching {
            site.web.frame = b
        } else if b.width > b.height {
            // 横向き: 左の空き(カメラの穴のある所)に、たての帯を置く
            let w = max(s.left, 58)
            let d = top - s.top
            rail.frame = CGRect(x: 0, y: d, width: w, height: b.height - d)
            let right = view.window?.windowScene?.interfaceOrientation == .landscapeLeft ? s.right : 0
            site.web.frame = CGRect(x: w, y: top, width: b.width - w - right, height: b.height - top)
        } else {
            let h = 50 + max(s.bottom - 8, 0)
            rail.frame = CGRect(x: 0, y: b.height - h, width: b.width, height: h)
            site.web.frame = CGRect(x: 0, y: top, width: b.width, height: b.height - h - top)
        }
        let f = site.web.frame
        bar.frame = CGRect(x: f.minX, y: f.minY, width: f.width, height: 2)
        retry.sizeToFit()
        retry.center = CGPoint(x: f.midX, y: f.midY)
        site.sendFrame()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    // MARK: 開く・戻る

    func open(_ s: Service, _ url: URL?) {
        if site?.service != s {
            site?.close()
            watching = false // 前のサービスの分を持ち越さない
            let x = SiteView(s, self)
            site = x
            view.insertSubview(x.web, belowSubview: rail)
            x.go(url ?? s.home)
        } else if let url {
            site?.go(url)
        } else if site?.stuck == true {
            site?.again() // 前に開けなかったときは、もう一度開く
        }
        guard let site else { return }
        retry.isHidden = true
        home.web.isHidden = true
        site.web.isHidden = false
        rail.isHidden = watching
        view.backgroundColor = .black
        site.web.setAllMediaPlaybackSuspended(false, completionHandler: nil)
        // パソコン用のページは、たて向きだと字が小さい。1回でも見たことのあるサービスは、はじめから横向きで開く
        turn(watching || s.desktop && Keep.shared.used(s) ? .landscape : .allButUpsideDown)
        view.setNeedsLayout()
    }

    /// 文の中から、開ける動画の住所を探して開く(共有やコピーで渡された文)
    @discardableResult
    func open(text: String) -> Bool {
        let d = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        for m in d?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [] {
            if let u = m.url, let s = Service.of(u) {
                open(s, s.fit(u))
                return true
            }
        }
        return false
    }

    func goHome() {
        guard atSite else { return }
        if watching { watch(false) }
        site?.web.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        site?.web.isHidden = true
        rail.isHidden = true
        bar.isHidden = true
        retry.isHidden = true
        home.web.isHidden = false
        view.backgroundColor = UIColor(named: "LaunchBG")
        Sync.push()
        home.shown()
        turn(.portrait)
    }

    /// そのサービスの控え(ログインも)を消して、まっさらに戻す
    func forget(_ s: Service, _ done: @escaping () -> Void) {
        if site?.service == s {
            site?.close()
            site = nil
            watching = false
        }
        let store = WKWebsiteDataStore.default()
        let all = WKWebsiteDataStore.allWebsiteDataTypes()
        store.fetchDataRecords(ofTypes: all) { rs in
            store.removeData(ofTypes: all, for: rs.filter { s.owns($0.displayName) }) { done() }
        }
    }

    func awake() { if !atSite { home.shown() } }

    private func tapped(_ i: Int) {
        switch i {
        case 0: goHome()
        case 1: if site?.web.canGoBack == true { site?.web.goBack() } else { goHome() }
        case 2: site?.again()
        default: inspect()
        }
    }

    // MARK: サイトの画面からの知らせ

    /// 字幕の画面が開いた・閉じた。next は、次の動画へ移ったが、そこでは字幕の画面が開かなかったとき(向きはそのまま)
    func watch(_ on: Bool, next: Bool = false) {
        guard watching != on, let site else { return }
        watching = on
        site.still(on)
        rail.isHidden = on || !atSite
        bar.isHidden = true
        if on { Keep.shared.use(site.service) } else { Sync.push() }
        if atSite { turn(on ? .landscape : next || site.service.desktop ? .allButUpsideDown : .portrait) }
        view.setNeedsLayout()
    }

    func loading(_ p: Double) {
        bar.isHidden = watching || p >= 1 || !atSite
        bar.setProgress(Float(p), animated: p > 0.15)
    }

    func trouble(_ on: Bool) { retry.isHidden = !on || !atSite }

    /// 動きをしらべて見せる(合言葉が入っていれば、記録も送る)
    func inspect() {
        guard let site else { return }
        site.report { [weak self] text, data in
            Log.add("しらべる", data)
            let v = UINavigationController(rootViewController: Report(text, Keep.shared.key.isEmpty))
            v.modalPresentationStyle = .formSheet
            self?.present(v, animated: true)
        }
    }
}

/// サービスを開いている間の、小さな帯(ホーム・戻る・更新・しらべる)
final class Rail: UIView {
    var onTap: ((Int) -> Void)?
    private var buttons: [UIButton] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(white: 0.07, alpha: 1)
        let items = [("house", "ホーム"), ("chevron.backward", "戻る"), ("arrow.clockwise", "更新"), ("stethoscope", "しらべる")]
        for (i, x) in items.enumerated() {
            var c = UIButton.Configuration.plain()
            c.image = UIImage(systemName: x.0, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium))
            c.imagePlacement = .top
            c.imagePadding = 3
            c.contentInsets = .zero
            c.baseForegroundColor = UIColor(white: 0.93, alpha: 1)
            var t = AttributedString(x.1)
            t.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
            c.attributedTitle = t
            let b = UIButton(configuration: c, primaryAction: UIAction { [weak self] _ in self?.onTap?(i) })
            b.accessibilityLabel = x.1
            addSubview(b)
            buttons.append(b)
        }
    }

    required init?(coder: NSCoder) { fatalError("使わない") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = bounds.width
        let h = bounds.height
        let s: CGFloat = 56
        if h > w {
            let ys: [CGFloat] = [18, 18 + s, h - 18 - s * 2, h - 18 - s] // まん中は、カメラの穴のために空ける
            for (i, b) in buttons.enumerated() { b.frame = CGRect(x: 0, y: ys[i], width: w, height: s) }
        } else {
            let one = w / CGFloat(buttons.count)
            for (i, b) in buttons.enumerated() { b.frame = CGRect(x: one * CGFloat(i), y: 0, width: one, height: 50) }
        }
    }
}

/// 「しらべる」の結果
final class Report: UIViewController {
    private let text: String
    private let alone: Bool

    init(_ text: String, _ alone: Bool) {
        self.text = text
        self.alone = alone
        super.init(nibName: nil, bundle: nil)
        title = "しらべた結果"
    }

    required init?(coder: NSCoder) { fatalError("使わない") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let t = UITextView(frame: view.bounds)
        t.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        t.isEditable = false
        t.font = .systemFont(ofSize: 14)
        t.textContainerInset = UIEdgeInsets(top: 14, left: 12, bottom: 30, right: 12)
        t.text = (alone ? "合言葉がまだ入っていないので、記録は送っていません。この画面の写真を撮るか、右上の「コピー」で控えてください。\n\n" : "この内容は、直すときに見られるように記録しました。\n\n") + text
        view.addSubview(t)
        navigationItem.leftBarButtonItem = UIBarButtonItem(primaryAction: UIAction(title: "とじる") { [weak self] _ in self?.dismiss(animated: true) })
        navigationItem.rightBarButtonItem = UIBarButtonItem(primaryAction: UIAction(title: "コピー") { [weak self] a in
            UIPasteboard.general.string = self?.text
            (a.sender as? UIBarButtonItem)?.title = "コピーしました"
        })
    }
}
