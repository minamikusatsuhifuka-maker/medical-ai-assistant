// 実行: node scripts/verify-sum-next-decision.mjs
import { sumNextDecision as d } from "../app/lib/sum-next-decision.js";
let n = 0;
const eq = (got, want, msg) => { if (got.go !== want.go || got.reason !== want.reason) { console.error("FAIL", msg, got); process.exit(1); } n++; console.log("  ✓", msg); };
const base = { gen0: 3, curGen: 3, resGen: 3, recordId: "x", copied: true, lastCopied: "要約A", text: "要約A" };
eq(d(base), { go: true, reason: "ok" }, "保存・コピー済み・中身が一致 → 切り替える");
eq(d({ ...base, copied: false, lastCopied: "前の何か" }), { go: false, reason: "copy-failed" }, "コピー失敗 → 手動コピーの小窓（院長が押すまで待つ）");
eq(d({ ...base, lastCopied: "別の患者の要約B" }), { go: false, reason: "copy-mismatch" }, "コピーの中身が別の患者の要約 → 止める");
eq(d({ ...base, lastCopied: null }), { go: false, reason: "copy-mismatch" }, "コピー成功の印なのに中身が分からない → 止める");
eq(d({ ...base, recordId: null }), { go: false, reason: "save" }, "保存の失敗 → 止める");
eq(d({ ...base, recordId: null, copied: false }), { go: false, reason: "save" }, "保存の失敗はコピーより先に止める");
eq(d({ ...base, curGen: 4 }), { go: false, reason: "gen" }, "途中で記録が切り替わった → 止める");
eq(d({ ...base, resGen: 2 }), { go: false, reason: "gen" }, "別の記録の要約 → 止める");
console.log(`✅ ${n} PASS`);
