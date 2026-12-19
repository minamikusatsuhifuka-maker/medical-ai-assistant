// 疾患見出しの「根拠」判定（指示書 helium-followup §1・2026-12-19）
// 目的: 要約の見出しに立てた病名が、書き起こしの中の語から立てられているかを数える。
//   2026-12-19 の Helium の比較で、名寄せの指標（括弧の中か外が名寄せ結果と同じ）は 100% なのに、
//   「痒」「腫れ」しかない診察に「じんましん」を立てる欠陥を素通りした。名寄せは「名前の書き方」しか見ていないため。
// 判定の決まり（docs/model-compare-standard.md に同じものを書いている。変えるときは両方）:
//   1. 見出しを「病名」と「症状」に分ける。症状の見出し（かゆみ・しこり・赤み など）は病名を言い切っていないので数えない。
//   2. 病名の見出しは、括弧の中（正式病名）があればそれを、無ければ括弧の外を「病名の部分」とする。
//      「・」「／」でつないだ見出しは、それぞれを別の病名として数える。
//   3. 病名の部分に、下の表 GROUNDING_TABLE の「鍵」が含まれれば、その行の「根拠になる語」のどれかが
//      書き起こしにあるときだけ「根拠あり」。鍵が複数当たれば長い鍵（より具体的な病名）を使う。
//      根拠になる語は、病名・通称・医師が使う呼び名だけ。症状の語（かゆい・赤い・乾燥 など）は入れない。
//      ただし (a) 「湿疹」「皮膚炎」だけの包括名（体部湿疹・手湿疹など）は、根拠が無くても「具体的な病名の根拠なし」とは
//      分けて数える（generic）。見出しのルール 5 が、部位の分かる湿疹を 5 分類で書くよう指示しているため。
//      (b) その病気にしか使わない薬（適応がその病名だけの薬）の名前が書き起こしにあれば「薬から根拠あり」として別に数える
//      （例: ロゼックス → 酒さ）。病名は言っていないが、医師がその病気として処方している。
//   4. 表に鍵が無い病名は、病名そのもの（末尾の「症」「炎」などを含めた全体）が書き起こしにあれば「根拠あり」、
//      無ければ「表に無い」として別に数え、人が読んで表に足すか判断する（黙って根拠ありにしない）。
//   5. 比べるときは音の表記ゆれを吸収する（ひらがな／カタカナ・長音・小さい字。drug-guard の normalizePhonetic）。
// サーバー・画面のどちらからも使える純関数だけを置く。今のところアプリ本体からは呼ばず、モデルの比較（scripts）で使う。
import { normalizePhonetic } from "./drug-guard.js";

// 症状の見出しに使われる語（病名を言い切っていない見出し）。見出しの「病名の部分」がこれで終わる・これを含むなら症状とみなす。
export const SYMPTOM_KEYS = [
  "かゆみ", "痒み", "そう痒", "瘙痒感", "しこり", "腫れ", "腫脹", "赤み", "発赤", "違和感", "不快感", "痛み", "疼痛",
  "乾燥", "薄毛", "抜け毛", "炎症", "皮膚症状", "皮疹", "ぶつぶつ", "できもの", "変色", "ざらつき", "肌荒れ", "皮むけ", "相談", "経過観察",
];

// 鍵 → 根拠になる語。鍵は見出しの病名の部分に含まれるかで当てる（「足白癬」は「白癬」の行）。
// 根拠になる語は書き起こしの中で探す（normalizePhonetic で表記ゆれを吸収）。
export const GROUNDING_TABLE = [
  { key: "蕁麻疹", words: ["蕁麻疹", "じんましん", "膨疹"] },
  { key: "じんましん", words: ["蕁麻疹", "じんましん", "膨疹"] },
  { key: "脂漏性皮膚炎", words: ["脂漏", "しろう"] },
  { key: "脂漏性湿疹", words: ["脂漏", "しろう"] },
  { key: "脂漏性角化症", words: ["脂漏性角化", "老人性いぼ", "年寄りいぼ", "老人いぼ"] },
  // 「トピー」は聞き違い「ハトピー」（2026-12-19 の比較の本6・医師も「ハトピーですね」と言っていた）を拾うため
  { key: "アトピー", words: ["アトピー", "トピー"], drugs: ["コレクチム", "モイゼルト", "ミチーガ"] },
  { key: "接触皮膚炎", words: ["かぶれ", "接触皮膚炎", "接触性皮膚炎"] },
  { key: "金属アレルギー", words: ["金属"] },
  { key: "アレルギー性鼻炎", words: ["鼻炎", "花粉症"] },
  { key: "花粉皮膚炎", words: ["花粉"] },
  { key: "皮脂欠乏", words: ["皮脂欠乏", "乾皮症", "乾燥肌", "ドライスキン"] },
  { key: "乾燥肌", words: ["皮脂欠乏", "乾皮症", "乾燥肌", "ドライスキン"] },
  { key: "汗疱", words: ["汗疱", "かんぽう"] },
  { key: "汗疹", words: ["汗疹", "あせも"] },
  { key: "湿疹", words: ["湿疹", "しっしん", "皮膚炎"], generic: true },
  { key: "皮膚炎", words: ["湿疹", "しっしん", "皮膚炎"], generic: true },
  { key: "ざ瘡瘢痕", words: ["ニキビ跡", "にきびあと", "ニキビのあと", "ざ瘡瘢痕", "瘢痕", "クレーター"] },
  { key: "ざ瘡", words: ["ニキビ", "にきび", "ざ瘡", "痤瘡", "アクネ", "吹き出物"], drugs: ["ベピオ", "ディフェリン", "エピデュオ", "デュアック"] },
  { key: "ニキビ", words: ["ニキビ", "にきび", "ざ瘡", "痤瘡", "アクネ", "吹き出物"], drugs: ["ベピオ", "ディフェリン", "エピデュオ", "デュアック"] },
  { key: "酒さ", words: ["酒さ", "酒皶", "しゅさ", "赤ら顔"], drugs: ["ロゼックス", "ロゼクス"] },
  { key: "赤ら顔", words: ["酒さ", "酒皶", "しゅさ", "赤ら顔"], drugs: ["ロゼックス", "ロゼクス"] },
  { key: "白癬", words: ["白癬", "水虫", "みずむし", "たむし", "いんきん"] },
  { key: "水虫", words: ["白癬", "水虫", "みずむし", "たむし", "いんきん"] },
  { key: "伝染性軟属腫", words: ["水いぼ", "みずいぼ", "軟属腫"] },
  { key: "水いぼ", words: ["水いぼ", "みずいぼ", "軟属腫"] },
  { key: "疣贅", words: ["いぼ", "疣贅"] },
  { key: "いぼ", words: ["いぼ", "疣贅"] },
  { key: "伝染性膿痂疹", words: ["とびひ", "飛び火", "膿痂疹"] },
  { key: "とびひ", words: ["とびひ", "飛び火", "膿痂疹"] },
  { key: "帯状疱疹", words: ["帯状疱疹", "たいじょうほうしん"] },
  { key: "単純疱疹", words: ["ヘルペス", "疱疹"] },
  { key: "ヘルペス", words: ["ヘルペス", "疱疹"] },
  { key: "乾癬", words: ["乾癬"], drugs: ["ドボベット", "マーデュオックス", "オテズラ"] },
  { key: "掌蹠膿疱症", words: ["掌蹠", "膿疱症"] },
  { key: "円形脱毛", words: ["円形"] },
  { key: "男性型脱毛", words: ["AGA", "男性型", "薄毛"], drugs: ["プロペシア", "ザガーロ", "フィナステリド", "デュタステリド"] },
  { key: "AGA", words: ["AGA", "男性型", "薄毛"], drugs: ["プロペシア", "ザガーロ", "フィナステリド", "デュタステリド"] },
  { key: "脱毛症", words: ["脱毛", "抜け毛", "薄毛", "ハゲ", "はげ"] },
  { key: "肝斑", words: ["肝斑", "かんぱん"] },
  { key: "老人性色素斑", words: ["シミ", "しみ", "色素斑", "日光黒子"] },
  { key: "シミ", words: ["シミ", "しみ", "色素斑", "日光黒子"] },
  { key: "色素沈着", words: ["色素沈着", "くすみ", "黒ずみ", "シミ"] },
  { key: "色素性母斑", words: ["ほくろ", "母斑"] },
  { key: "ほくろ", words: ["ほくろ", "母斑"] },
  { key: "尋常性白斑", words: ["白斑", "白なまず"] },
  { key: "多汗症", words: ["多汗", "汗が多", "汗っかき", "汗かき"] },
  { key: "陥入爪", words: ["巻き爪", "陥入爪", "食い込"] },
  { key: "巻き爪", words: ["巻き爪", "陥入爪", "食い込"] },
  { key: "爪囲炎", words: ["爪囲炎", "ひょう疽", "爪の周り", "爪のまわり"] },
  { key: "胼胝", words: ["たこ", "胼胝"] },
  { key: "鶏眼", words: ["うおのめ", "魚の目", "鶏眼"] },
  { key: "粉瘤", words: ["粉瘤", "ふんりゅう", "アテローム", "表皮嚢腫"] },
  { key: "毛包炎", words: ["毛包炎", "毛嚢炎", "おでき"] },
  { key: "毛嚢炎", words: ["毛包炎", "毛嚢炎", "おでき"] },
  { key: "痒疹", words: ["痒疹"] },
  { key: "瘙痒症", words: ["瘙痒症", "掻痒症", "そう痒症", "そうよう"] },
  { key: "虫刺", words: ["虫", "刺され", "かまれ", "噛まれ"] },
  { key: "マダニ", words: ["ダニ"] },
  { key: "熱傷", words: ["やけど", "火傷", "熱傷"] },
  { key: "擦過傷", words: ["擦り傷", "すり傷", "擦過", "擦りむ"] },
  { key: "びらん", words: ["びらん", "ただれ", "糜爛"] },
  { key: "紫斑", words: ["紫斑", "あざ", "内出血"] },
  { key: "足部臭", words: ["臭い", "におい", "匂い"] },
];

const norm = (s) => normalizePhonetic(String(s ?? ""));

// 見出し 1 行（「# 」の後ろ）を病名の部分に分ける。
// 返り値: [{ term, kind: "symptom"|"disease" }]
export function headingTerms(heading) {
  const h = String(heading ?? "").trim().replace(/\(/g, "（").replace(/\)/g, "）");
  if (!h) return [];
  const inner = (h.match(/（([^（）]+)）/) || [])[1];
  const outer = h.replace(/（[^（）]*）/g, "").trim();
  const base = (inner && inner.trim()) || outer;
  return base.split(/[・／/、,]/).map((t) => t.trim()).filter(Boolean).map((term) => ({
    term,
    kind: SYMPTOM_KEYS.some((k) => term.includes(k)) && !GROUNDING_TABLE.some((r) => term.includes(r.key)) ? "symptom" : "disease",
  }));
}

// 1 つの病名が書き起こしに根拠を持つか。
// 返り値: { status: "grounded"|"grounded_by_drug"|"ungrounded"|"unknown", key, evidence, generic }
export function groundTerm(term, transcript) {
  const nt = norm(transcript);
  const has = (w) => { const nw = norm(w); return nw && nt.includes(nw); };
  const rows = GROUNDING_TABLE.filter((r) => term.includes(r.key)).sort((a, b) => b.key.length - a.key.length);
  if (rows.length) {
    const row = rows[0];
    const generic = !!row.generic;
    const ev = row.words.find(has);
    if (ev) return { status: "grounded", key: row.key, evidence: ev, generic };
    const dv = (row.drugs || []).find(has);
    if (dv) return { status: "grounded_by_drug", key: row.key, evidence: dv, generic };
    return { status: "ungrounded", key: row.key, evidence: null, generic };
  }
  const whole = norm(term);
  if (whole && nt.includes(whole)) return { status: "grounded", key: null, evidence: term };
  return { status: "unknown", key: null, evidence: null };
}

// 要約全体の見出しを判定する。
// 返り値: { diseases, grounded, groundedByDrug: [...], ungrounded: [...]（具体的な病名）, ungroundedGeneric: [...]（湿疹・皮膚炎の包括名）,
//          unknown: [...]（表に無い）, symptoms }
export function gradeHeadingGrounding(summaryText, transcript) {
  const r = { diseases: 0, grounded: 0, groundedByDrug: [], ungrounded: [], ungroundedGeneric: [], unknown: [], symptoms: 0 };
  for (const m of String(summaryText ?? "").matchAll(/^#[ \t　]+(.+?)[ \t　]*$/gm)) {
    const heading = m[1];
    for (const { term, kind } of headingTerms(heading)) {
      if (kind === "symptom") { r.symptoms++; continue; }
      r.diseases++;
      const g = groundTerm(term, transcript);
      if (g.status === "grounded") r.grounded++;
      else if (g.status === "grounded_by_drug") r.groundedByDrug.push({ heading, term, key: g.key, drug: g.evidence });
      else if (g.status === "ungrounded") (g.generic ? r.ungroundedGeneric : r.ungrounded).push({ heading, term, key: g.key });
      else r.unknown.push({ heading, term });
    }
  }
  return r;
}
