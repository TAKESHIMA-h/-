# 長期投資レーダー

日本株の長期投資候補10銘柄を、根拠・リスク・やめどきつきで並べるページ。

- `research.json` … 調べた根拠と点数。毎回の調査で書き換えるのはここだけ
- `update.py` … 株価とニュースを取得し、`data.json` と `index.html` を作る(`python3 update.py`)
- `history.json` … 予想の記録。答え合わせに使うので、過去の行は消したり直したりしない
- `template.html` … 画面。`index.html` は自動生成なので直接直さない
- `charts.json` … 折れ線グラフ用の終値(自動生成)
- `worker.src.js` … 20秒ごとに株価を取り次ぐCloudflare Workerの元。`worker.js` は画面込みの完成品(自動生成)
- `test_update.py` … 計算のテスト(`python3 -m unittest test_update`)

## 調査で更新するときの決まり

- 根拠には必ず出典URLをつける。確認できない数字は書かない
- 悪い材料も同じように探し、`ev` と `risk` に書く
- `s` は [業績に出ているか, 追い風, 続きやすさ] 各20点。変えるときは理由になる出典を足す
- `exit`(やめどき)に当たったら点数を下げ、候補の入れ替えを検討する
- 終わった `events` は消し、`researched_on` を調べた日に直す
- 「必ず上がる」などの断定はしない
