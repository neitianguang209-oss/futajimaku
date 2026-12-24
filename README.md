# ふたじまく

YouTube・Netflix・プライム・ビデオを見るとき、英語と日本語の字幕を2つ同時に出す、自分専用の道具です(英語の勉強用)。

- **iPhone・iPad**: 専用アプリ(`ios/`)。アプリの中でサイトを開き、字幕の画面を重ねます
- **パソコン**: Chrome の拡張機能(`pc/`)。いつもの Chrome で開いた3つのサイトに、同じ字幕の画面を重ねます。入れ方: `chrome://extensions` を開く → 右上の「デベロッパー モード」を入れる(入れたままにする)→「パッケージ化されていない拡張機能を読み込む」で `pc` フォルダを選ぶ
- **サイトに差し込む台本**: `src/` → `tools/build.py` で `app/` の3つのファイルと、`pc/` の `hook.js`・`view.js`・`pc.zip` にまとめる。直した版は、アプリを入れ直さなくても届きます(パソコンでは、`pc/` の中身が新しくなると自分で読み直す)
- **ホームの画面**: `src/home/` → `index.html`(ブラウザ用)と `app/home.html`(アプリ用)

しないこと: 広告を消す・動画や音を保存する・字幕を書き出す・サイトのログイン欄を読む。

## 直すとき

```
python -I tools/build.py          # app/ と index.html を作り直す
python -I test/run.py core ui     # 部品の試験(serve.ps1 を動かしておく)
python -I test/sites.py           # 3つのサービスのつなぎ役(作りもののページで)
python -I test/yt_flow.py iphone  # 本物の YouTube(ログインなし。字幕だけ作りもの)で、開いて・閉じて・次へ送るまで
python -I test/home.py            # ホームの画面
python -I test/touch.py           # 指の押し方(本物の指の知らせを送る。2回押し・1回押し)
python -I test/pc.py              # パソコン版(画面なしの Chrome に pc.zip の中身を入れて、作りもののサイトと裏側で動かす。3分ほど)
python -I test/ura.py             # 裏側(作りものの控えと AI・早回しの時計で、Edge Function の中身をそのまま動かす)
```

- サービスごとの違いは `src/sites/*.js` だけに書く。ページの中身を読む側は `src/hook.js`、画面の側は `src/view.js`・`src/ui.js`
- パソコン版の受け口: `pc/bridge.js` が、アプリと同じ形の `FUTA_NATIVE` を画面の側に用意し、`pc/back.js`(裏の台本)が `SiteView.swift`・`HomeView.swift`・`Keep.swift`・`Cloud.swift` と同じ答えを返す。アプリの側の答え方を変えたら、ここも直す。合言葉の鍵は裏の台本とホームだけが持ち、サイトのページには渡さない。1分以上かかる返事は `pc/wait.html` が待つ(裏の台本は、30秒返事の来ない通信で止められるため)
- アプリの組み立てはクラウドの Mac(`.github/workflows/ios.yml`)。同じ所で、iPhone・iPad のシミュレーターを使った確かめ(`ios/UITests`)も動く
- 裏側は Supabase の `futa_api`(表現・続きから・記録)と、関数 `futajimaku`(単語の説明・日本語への訳・英語への訳・だれのセリフか・やさしい英語・熟語の線・「調べる」の文のカード)。中身を理由に AI が断った所は控えて、3日はくり返し頼まない。関数は、GitHub のコミットを指す1行の `import` で置いてある(直したら、新しいコミットを指すように置き直す。先に裏側、あとから台本の順)
- だれのセリフか: 大きい AI が台本の全部から人の一覧を作り、1行ずつに番号を付ける。大きい AI は無料で使える回数が少ない(1日に20回ずつ、日本時間の17時ごろに戻る)ので、小さい AI は「3回とも同じ答え」の所だけを出す。一覧には `sig`(しるし)が付いていて、アプリが持つ一覧と裏側の一覧が食いちがうと `{need:'cast'}` を返す
