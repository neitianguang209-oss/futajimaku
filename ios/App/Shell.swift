import UIKit
import WebKit

/// 向きの段階(iPhone だけ。iPad は、いつもどの向きでもよい)
enum Step: String {
    case free // ふだん: 持ったとおりに回る
    case wide // 見ている間: 横だけ
    case back // 戻っている途中: 縦だけ。横に持ったままでも縦になり、端末が一度でも縦に持たれたら「ふだん」に戻る
}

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
        c.baseBackgroundColor = .label
        c.baseForegroundColor = .systemBackground
        c.cornerStyle = .large
        c.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 26, bottom: 14, trailing: 26)
        retry.configuration = c
        retry.addAction(UIAction { [weak self] _ in
            self?.retry.isHidden = true
            self?.site?.again()
        }, for: .touchUpInside)
        retry.isHidden = true
        view.addSubview(retry)
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        for n in [UIDevice.orientationDidChangeNotification, UIScene.didActivateNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(moved), name: n, object: nil)
        }
    }

    // MARK: 向き

    /// 字幕の画面が、いま目の前に出ているか(ホームの裏で開いただけのときは、向きを変えない)
    private var wide: Bool { watching && atSite }
    private var back = false // 縦に戻している途中か
    /// いまの段階。「見ている間」は覚えずに、いつもいまの様子から決める(落ちたりページが入れ替わったりしたときに、残らないように)
    var step: Step { wide ? .wide : back ? .back : .free }
    private var turns = 0 // 向きを頼んだ番号。古いやり直しを捨てるのに使う
    private var later: UIInterfaceOrientationMask? // 前に出たときに、頼み直す向き
    private var spare = false // 回り終わっても形が合わないときの、頼み直し1回分
    private var nudged = Date.distantPast

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        if !Service.phone { return .all }
        switch step {
        case .free: return .allButUpsideDown
        case .wide: return .landscape
        case .back: return .portrait
        }
    }
    override var prefersStatusBarHidden: Bool { wide }
    override var prefersHomeIndicatorAutoHidden: Bool { wide }

    /// 段階を変えて、向きを頼む。縦を頼むのは、戻るときだけ
    private func turn(_ want: UIInterfaceOrientationMask) {
        back = want == .portrait && Service.phone
        turns += 1
        later = nil
        spare = true
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfSupportedInterfaceOrientations()
        ask(want)
        soon()
    }

    private func ask(_ want: UIInterfaceOrientationMask, again: Bool = true) {
        guard Service.phone, let scene = view.window?.windowScene else { return }
        // 前に出きっていない間(起動の途中など)の頼みは、通らないことがある。前に出たときに、もう一度頼む
        later = scene.activationState == .foregroundActive ? nil : want
        if scene.activationState == .background { return }
        // いまの向きの値は古いことがある。「もう合っている」と省くのは、どの向きでもよいときだけ
        let now: UIInterfaceOrientationMask = scene.interfaceOrientation.isLandscape ? .landscape : .portrait
        if step == .free, !want.intersection(now).isEmpty { return }
        let n = turns
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { [weak self] e in
            let why = "\(e)"
            // 許す向きの読み直しが間に合わずに断られることがある。少し待って、1回だけやり直す
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                guard let self, self.turns == n else { return }
                if again {
                    self.ask(want, again: false)
                } else if self.later == nil {
                    Log.add("向きが変わらない", ["error": why, "step": self.step.rawValue])
                }
            }
        }
    }

    /// 回り終わった・持ち替えた・前に出た(横から反対の横へ持ち替えたときは、viewWillTransition が来ない)
    @objc private func moved() {
        settle()
        soon()
    }

    /// 回った直後は、空きや持ち方の値が古いことがある。少しおいて、もう一度そろえる
    private func soon() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.settle() }
    }

    private func settle() {
        let tall = view.bounds.height > view.bounds.width
        if let want = later {
            ask(want)
        } else if spare, step == .wide && tall || step == .back && !tall {
            spare = false // 回っている最中に頼むと、断られ続けたり聞き流されたりして、そのまま固まることがある。もう1回だけ頼む
            ask(step == .wide ? .landscape : .portrait)
        }
        // 縦に戻りきって、端末も縦に持たれたら「ふだん」へ(平置きや、持ち方が分からないときは、そのまま待つ)
        if back, tall, UIDevice.current.orientation.isPortrait {
            back = false
            setNeedsUpdateOfSupportedInterfaceOrientations()
        }
        nudge()
        view.setNeedsLayout()
        view.layoutIfNeeded() // この中で、台本にも大きさを知らせる
        site?.pin()
    }

    /// iOS 27 では、回っても空き(safeAreaInsets)が前の向きのまま残ることがある。1pt 動かして戻すと、数え直される
    private func nudge() {
        let s = view.safeAreaInsets
        let side = s.left + s.right
        let old = view.bounds.width > view.bounds.height ? side == 0 && s.top > 30 : side > 0
        guard Service.phone, old, Date().timeIntervalSince(nudged) > 0.5 else { return }
        nudged = Date()
        additionalSafeAreaInsets.top += 1
        view.layoutIfNeeded()
        additionalSafeAreaInsets.top -= 1
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.moved() }
    }

    // MARK: 明るさ

    /// アプリ全体の明るさを変える。知らない値なら、変えずに false を返す
    func look(_ v: Any?) -> Bool {
        guard let x = (v as? String).flatMap({ Look(rawValue: $0) }) else { return false }
        Keep.shared.look = x
        view.window?.overrideUserInterfaceStyle = x.style
        setNeedsStatusBarAppearanceUpdate()
        site?.got(["look": x.rawValue])
        return true
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { atSite && site?.service.desktop == true ? .lightContent : .default }

    /// まわりの色。YouTube のページは明るさの設定に従うので、まわりも合わせる。Netflix とプライムのページは、いつも黒。見ている間も黒
    private func paint() {
        guard atSite, let site else {
            view.backgroundColor = UIColor(named: "LaunchBG")
            return
        }
        let dark = site.service.desktop
        let c: UIColor = dark || watching ? .black : .tone(1, 0)
        view.backgroundColor = c
        site.web.backgroundColor = c
        site.web.scrollView.backgroundColor = c
        rail.overrideUserInterfaceStyle = dark ? .dark : .unspecified
        retry.overrideUserInterfaceStyle = dark ? .dark : .unspecified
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
            watch(false, next: true) // ホームの裏に残っていた字幕の画面を、次のページへ持ち越さない
            site?.go(url)
        } else if site?.stuck == true {
            site?.again() // 前に開けなかったときは、もう一度開く
        }
        guard let site else { return }
        retry.isHidden = true
        home.web.isHidden = true
        site.web.isHidden = false
        rail.isHidden = watching
        paint()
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
        home.web.isHidden = false // 字幕の画面を閉じるより先に出す(向きを2回頼まないように)
        if watching { watch(false) }
        site?.web.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        site?.web.isHidden = true
        rail.isHidden = true
        bar.isHidden = true
        retry.isHidden = true
        paint()
        Sync.push()
        home.shown()
        turn(.portrait)
    }

    /// そのサービスの控え(ログインも)を消して、まっさらに戻す
    func forget(_ s: Service, _ done: @escaping () -> Void) {
        if site?.service == s {
            goHome()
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

    /// 字幕の画面が開いた・閉じた。next は、本人が閉じたのではなく、次の動画へ移った・ページが入れ替わったとき(向きはそのまま)
    func watch(_ on: Bool, next: Bool = false) {
        guard watching != on, let site else { return }
        watching = on
        site.still(on)
        rail.isHidden = on || !atSite
        bar.isHidden = true
        paint()
        if on { Keep.shared.use(site.service) } else { Sync.push() }
        if atSite { turn(on ? .landscape : next || site.service.desktop ? .allButUpsideDown : .portrait) }
        view.setNeedsLayout()
        guard on else { return }
        // 大きさの変わり目は、回り終わってからも少し続く。はじめの6秒は、倍率のずれを見張る
        for k in 1...12 { DispatchQueue.main.asyncAfter(deadline: .now() + Double(k) * 0.5) { [weak self, weak site] in if self?.site === site { site?.pin() } } }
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

extension UIColor {
    /// 明るいときと暗いときで変わる灰色(0 が黒、1 が白)
    static func tone(_ light: CGFloat, _ dark: CGFloat) -> UIColor {
        UIColor { UIColor(white: $0.userInterfaceStyle == .light ? light : dark, alpha: 1) }
    }
}

/// サービスを開いている間の、小さな帯(ホーム・戻る・更新・しらべる)
final class Rail: UIView {
    var onTap: ((Int) -> Void)?
    private var keys: [Key] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .tone(0.97, 0.07)
        let items = [("house", "ホーム"), ("chevron.backward", "戻る"), ("arrow.clockwise", "更新"), ("stethoscope", "しらべる")]
        for (i, x) in items.enumerated() {
            let k = Key(x.0, x.1)
            k.addAction(UIAction { [weak self] _ in self?.onTap?(i) }, for: .touchUpInside)
            addSubview(k)
            keys.append(k)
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
            for (i, k) in keys.enumerated() { k.put(CGRect(x: 0, y: ys[i], width: w, height: s)) }
        } else {
            let one = w / CGFloat(keys.count)
            for (i, k) in keys.enumerated() { k.put(CGRect(x: one * CGFloat(i), y: 0, width: one, height: 50)) }
        }
    }
}

/// 帯のボタン1つ。絵と字の場所は自分で決める(UIButton に任せると、回っても前の向きの場所に残り、横向きで字がページの下に隠れた)
private final class Key: UIButton {
    private let icon: UIImageView
    private let name = UILabel()

    init(_ image: String, _ title: String) {
        icon = UIImageView(image: UIImage(systemName: image, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)))
        super.init(frame: .zero)
        let ink = UIColor.tone(0.15, 0.93)
        icon.tintColor = ink
        name.textColor = ink
        name.font = .systemFont(ofSize: 10, weight: .semibold)
        name.text = title
        name.sizeToFit()
        addSubview(icon)
        addSubview(name)
        accessibilityLabel = title
    }

    required init?(coder: NSCoder) { fatalError("使わない") }

    override var isHighlighted: Bool {
        didSet { for v in subviews { v.alpha = isHighlighted ? 0.4 : 1 } }
    }

    func put(_ f: CGRect) {
        frame = f
        icon.center = CGPoint(x: f.width / 2, y: f.height / 2 - 7.5)
        name.center = CGPoint(x: f.width / 2, y: f.height / 2 + 11.5)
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
