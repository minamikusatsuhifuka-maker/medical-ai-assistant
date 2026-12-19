// 「⚡要約して次へ」で、次の記録に切り替えてよいかの判定（summarize-and-next-button・summarize-next-adjust §1）
// - 要約を作った記録と今の記録が、押したときと同じであること（世代）
// - 保存が成功していること（記録の id がある）
// - コピー: 成功していて中身がこの要約 → 切り替える／成功したのに中身が違う → 誤りなので止める
//           失敗 → 手動コピーの小窓を出し、院長が「コピーしたので次へ」を押すまで待つ（無言で進めない・止めっぱなしにもしない）
export function sumNextDecision({ gen0, curGen, resGen, recordId, copied, lastCopied, text }) {
  if (resGen !== gen0 || curGen !== gen0) return { go: false, reason: "gen" };
  if (!recordId) return { go: false, reason: "save" };
  if (copied && lastCopied === text) return { go: true, reason: "ok" };
  if (copied) return { go: false, reason: "copy-mismatch" };
  return { go: false, reason: "copy-failed" };
}
