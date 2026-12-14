# YouTube 単語帳

YouTube の文字起こしで選んだ英単語を、`Alt + E` で Google スプレッドシートに保存する道具です。
単語・意味（Google 翻訳）・スラングの意味（Wiktionary）・動画の中の文と訳・場面へのリンクが、
動画ごとのシートに動画の流れの順で並びます。

## 中身

| 場所 | 役割 |
|---|---|
| `extension/` | Chrome 拡張機能。選んだ単語・文・時間・動画のタイトルを集めて送る |
| `apps-script/Code.gs` | スプレッドシートに貼るプログラム。翻訳・スラング探し・書き込みをする |
| `guide/START-HERE.template.html` | 使う人向けの手順書（ビルド時にコードが埋め込まれる） |
| `tools/` | テストと、配る用の zip を作るスクリプト |

## 配る用の zip を作る

```bash
node youtube-tangocho/tools/build.mjs
```

`youtube-tangocho/dist/youtube-tangocho.zip` ができます。中の `START-HERE.html` に準備の手順があります。

## テスト

```bash
node youtube-tangocho/tools/test-code-gs.mjs
```

```bash
node youtube-tangocho/tools/test-extension.mjs
```

1つ目は、Google のサービスのにせものの上で `Code.gs` を動かします。
2つ目は、Chromium に拡張機能を入れて、YouTube そっくりのページで `Alt + E` を押します（Playwright が必要です）。
本物の Google 翻訳・スプレッドシート・YouTube にはつながりません。

アイコンを作り直すときは `python3 youtube-tangocho/tools/make-icons.py`（Pillow と IPA ゴシックが必要）。
