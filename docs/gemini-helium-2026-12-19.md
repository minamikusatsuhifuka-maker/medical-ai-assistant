# Gemini Helium への移行の記録（2026-12-19・指示書 gemini-helium）

## §1 実在と仕様
- 本番の鍵で ListModels（75 件）。`gemini-helium`（Gemini Helium）と `gemini-4-helium`（Gemini 4 Helium）の両方が並ぶ。どちらも入力 1,048,576・出力 65,536・thinking あり。
- **`gemini-4-helium` を呼んでも、応答の modelVersion は `gemini-helium`**（別名）。このアプリは `gemini-helium` だけを使う。
- `gemini-helium` の modelVersion は `gemini-helium`（ほかのモデルへの別名ではない）。
- thinkingLevel は **minimal / low / medium / high / xhigh / max がすべて 200**。未指定は high 相当。
  - 短い質問での思考トークン：未指定 366・minimal 0・low 104・medium 159・high 712・xhigh 571・max 376。
- 料金（公式 pricing・Paid tier・1M トークンあたり）：入力 $1.50・出力 $7.50（思考込み）・キャッシュ $0.075（implicit のみ）。Hydrogen と同じ。無料枠あり。
- `app/lib/pricing.js` に `gemini-helium` と `gemini-4-helium` の行を足した（f19c9d2）。

## §2 thinkingLevel と出力上限
- 今までの `thinkingLevelFor` は名前に版の数字が無い `gemini-helium` を「付けない」と判断し、既定の high で動くところだった。Helium にも作業ごとの強さを必ず付けるようにした（b1ca98d）。要約・補正・誤字直し・取り出しは low、議事録の要約は medium。
- dev（本番の鍵）で各ルートを本物の書き起こしで呼び、Gemini への呼び出しの数を横で記録した（すべて Helium・すべて STOP）。

| ルート | 強さ | 上限 | 思考（最大） | 本文（最大） | 使用率（最大） |
|---|---|---|---|---|---|
| extract-rx（5 回） | low | 2500 | 254 | 224 | 17% |
| transcript-clean（3 回） | low | 8192 | 2835 | 1562 | **54%** |
| fix-typos（3 回） | low | 4000 | 649 | 267 | 17% |
| minutes-typos（2 回） | low | 4000 | 495 | 380 | 22% |
| scan-noise（2 回） | low | 3000 | 1521 | 252 | **59%** |
| summarize（共通・ストリーム） | low | 8192 | 524 | 620 | 14% |
| minutes-summarize 短い（1 段） | medium | 32768 | 1603 | 1348 | 9% |
| minutes-summarize 長い（分割 2 ＋ 統合） | medium | 8192 / 32768 | 2252 | 5408 | 51% |
| explain-extract | low | 8192 | 0 | 784 | 10% |
| intake-extract | low | 8192 | 0 | 631 | 8% |
| 診察の要約（§4 の 50 回） | low | 8192 | 1155 | 本文は数百 | 2 割未満 |

- 使用率が 5 割を超えた 2 つだけ上限を広げた（dd1f3db）：scan-noise 3000 → 5000、transcript-clean 8192 → 16384。課金は使った分だけなので、広げても費用は増えない。
  - transcript-clean は書き起こしをほぼそのまま出し直すので、長い診察ほど本文が増える。途中で切れると、切れた補正文がそのまま返る作り。

## §3 共通の順番（bff0c82）
- `GEMINI_MODELS` = Helium → Hydrogen → 3.8 → 3.6 → 3.5 → 2.5。3.7 は 3.8 の別名なので外した（古い選好 `gemini-3-7-flash` で呼べるので見張りには残す）。
- 見張り（`ACTIVE_MODELS`）に `gemini-helium` を足した。
- 画面の表示は `model-labels.js` が `GEMINI_MODELS` から作る（「使うモデル: Gemini Helium」「Gemini Helium → 4 Hydrogen → 3.8」）。
- explain-extract・intake-extract・transcript-clean は自前でモデルを回していて、検証用の「わざと失敗」の仕掛けが入っていなかったので足した（開発時だけ効く）。
- **わざと失敗させた確認**（dev を `GEMINI_TEST_FAIL_MODELS=gemini-helium`）
  - extract-rx・transcript-clean は `gemini-4-hydrogen`（modelVersion も Hydrogen）で作られた。
  - セミナー学習・カウンセリング分析・ジャーニーマップは「⚠ Gemini Helium が使えず Gemini 4 Hydrogen で生成」。pageerror ゼロ（`scripts/verify-scenario-analysis-model-fixed.cjs`）。

## §4 診察の要約：Hydrogen(Low) と Helium(Low)
**条件**
- 実際の診察 10 本（直近 45 日の soap-std・採用薬が出るもの 8 本・出ないもの 2 本・書き起こし 721〜3183 字）。各本 5 回、順番を交互にした。
- プロンプトは本番と同じ組み立て（soap-std ＋ 禁止 ＋ 薬剤名 ＋ 見出し・5680 字）。ストリーミング・temperature 0.3・上限 8192。
- Gemini を直接呼んだ。records は作っていない。書き起こしと要約の本文はディスクに残していない。

| | Hydrogen（Low） | Helium（Low） |
|---|---|---|
| **疾患見出しが名寄せ後の名前** | 67/67 | 65/65 |
| 会話に無い部位を付けた | 0 | 0 |
| 裸の「湿疹」 | 0 | 0 |
| 薬剤名の取りこぼし | 0 | 0 |
| 薬剤名の誤りの疑い（薬剤ガードの印） | 0 | 2（本7 のエピデュオゲル(中止)・ベンゾイル） |
| 処方状態の注記 | 103/113（91%） | 111/124（90%） |
| 注記の内訳 | 新規 22・継続 21・残薬 5・状態不明 55 | 新規 26・継続 25・残薬 5・中止 1・状態不明 54 |
| 最初の文字まで（中央値／9 割／最大） | 5.3 秒／7.5 秒／15.7 秒 | **4.5 秒**／9.3 秒／**36.7 秒** |
| 完了まで（中央値／9 割） | 5.9 秒／8.5 秒 | 5.2 秒／9.7 秒 |
| 1 回の入力（平均） | 4561 | 4561 |
| 1 回の思考（平均／最大） | 829／1478 | 601／1155（0 の回が 2） |
| 1 回の本文（平均） | 119 | 141 |
| 1 回の金額（平均） | $0.0112（約 1.74 円） | $0.0097（約 1.50 円） |
| 途中で切れた | 0 | 0 |

**見出しの中身を見直した結果**（本1・本2 は 5 回ずつ見出しを並べた）
- 本1：書き起こしは「痒」「腫れ」だけで、医師は病名を言っていない。Hydrogen は「かゆみ」4/5・「じんましん（蕁麻疹）」1/5。**Helium は「じんましん（蕁麻疹）」5/5**（1 回は「金属アレルギー」も別の見出し）。
- 本2：書き起こしに「脂漏」の語は無い。Hydrogen は「頭部湿疹」4/5・「頭皮の違和感」1/5（脂漏性皮膚炎は 0/5）。**Helium は「脂漏性皮膚炎」3/5**。
- 見出しのルール 4（病名が特定できなければ症状名だけ）に照らすと、Helium は言っていない病名を言い切る傾向がある。名寄せの指標（括弧の中か外が名寄せ結果と同じ）では、この差は拾えない。
- 本7 のエピデュオゲル(中止) は、もう一度流すと Hydrogen も同じように書いた。Helium だけの癖ではない（書き起こしの崩れた音に当てている）。
- Helium の遅い回（19.2 秒・36.7 秒・10.2 秒）は思考が 410〜681 と少ない。待ち時間は Google 側の混み具合とみられる（公開翌日）。

**判断（1e130b0）**
- 同等以上とは言えないので、**既定は Hydrogen のまま**。
- 設定 ▸ 要約AIモデル は Helium / Hydrogen（既定）/ 3.8 Flash の 3 つにした。Helium の鎖は Helium → Hydrogen → 3.8 → 3.6。
- 検証：`scripts/verify-scenario-exam-helium.cjs`（helium＝選ぶと共有の値に exam-helium・要約は Gemini Helium／fallback＝「⚠ Gemini Helium が使えず Gemini 4 Hydrogen で生成」）。サーバーは本番の共有の値を読むので、この検証の dev はサーバー側の Supabase の宛先を外して起動した（本番の設定は書き換えていない）。

## §5 比較（847e26f）
- `EXAM_COMPARE_MODELS` を Helium / 4 Hydrogen / 3.6 に。ボタンは「⚖ Helium/4/3.6 比較」。
- 1 回の金額（検証の短い書き起こし）：Helium 約 1.3 円・Hydrogen 約 0.9 円・3.6 約 0.5 円＝約 2.7 円。
- 検証：`scripts/verify-scenario-exam-compare.cjs`（all／fail＝dev を `GEMINI_TEST_FAIL_MODELS=gemini-helium`）。

## §7 前の指示書の状況と 2 週間の集計
- site-map-and-heading-decision：§1 42c66bd・§2 721d0df・§3 4b5b515 で済んでいる。
- 2 週間の集計（`scripts/report-exam-model.mjs 2026-11-15 2026-11-28`）
  - 診察の要約 175 件・$2.451（約 380 円）。Hydrogen 170 件・3.8 4 件（設定が 3.8 の端末）・3.6 1 件。
  - 空応答 0・途中で切れた 0・フォールバック 0・全滅 0。
  - extract-rx 172 回：空（JSON が読めない）0・切れた 0（薬 0 件は 69 回）。
  - 補正の長さの比が 0.9 未満：0 回。ただし**書き起こし補正は 11/15 以降、本番で 1 回も呼ばれていない**（記録 0 件）。
- その後（11-29〜12-18）：133 件・約 296 円。空応答 3 回（Hydrogen 2・3.8 1）はどれも書き起こし 52 字の回で、本文が 0〜9 字のまま STOP（思考の食い潰しではない）。このとき 2 回フォールバックが働いた。途中で切れた 0。
