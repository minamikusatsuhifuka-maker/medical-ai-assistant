// 診察の要約のモデル比較（標準の手順・docs/model-compare-standard.md）。2026-12-19 helium-followup §1 で作った。
// 実際の診察の書き起こし N 本を、モデルごとに RUNS 回、本番と同じプロンプト・同じ設定で要約させ、標準の項目を数える。
//   - 疾患見出しが名寄せ後の名前か（名前の書き方）
//   - 【言っていない病名】見出しの病名が書き起こしに根拠のある語から立てられているか（app/lib/heading-grounding.js）
//   - 会話に無い部位を付けたか・裸の「湿疹」
//   - 薬剤名の誤りの疑い（drug-guard）・取りこぼし・処方状態の注記
//   - 最初の文字まで・完了まで・入力/思考/本文のトークン・金額・終わり方
// 実行（本番の env はメモリ上だけ・docs/runbook-prod-env.md）:
//   npx vercel env run -e production --cwd <リンク情報だけのフォルダ> -- \
//     env MODELS=gemini-4-hydrogen,gemini-helium RUNS=5 OUT=<作業用>/result.json node scripts/compare-exam-models.mjs
//   THINKING（既定 low）・N（既定 10）・DAYS（既定 45）も変えられる。
// 守ること: records は読むだけ（作らない）。書き起こしと要約の本文はディスクに書かない（OUT には数と見出しの病名だけ）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { DRUG_NAME_PROMPT_RULES, markUngroundedDrugs, normalizePhonetic } = await import(R + "/app/lib/drug-guard.js");
const { DISEASE_HEADING_PROMPT_RULES, toCanonicalDisease, BODY_CATEGORY_MAP, ECZEMA_UNKNOWN_SITE } = await import(R + "/app/lib/disease-canonical.js");
const { DRUG_MASTER } = await import(R + "/app/lib/drug-master.js");
const { calcCost } = await import(R + "/app/lib/pricing.js");
const { applyThinking } = await import(R + "/app/lib/gemini-models.js");
const { gradeHeadingGrounding } = await import(R + "/app/lib/heading-grounding.js");

const MODELS = (process.env.MODELS || "gemini-4-hydrogen,gemini-helium").split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Number(process.env.RUNS || 5);
const N = Number(process.env.N || 10);
const DAYS = Number(process.env.DAYS || 45);
const THINKING = process.env.THINKING || "low";
const OUT = process.env.OUT;
const key = process.env.GEMINI_API_KEY;
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL, SK = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!key || !SB || !SK || !OUT) { console.error("GEMINI_API_KEY・NEXT_PUBLIC_SUPABASE_URL・NEXT_PUBLIC_SUPABASE_ANON_KEY・OUT が要る"); process.exit(1); }

// ---- 本番と同じプロンプト（page.js の soap-std ＋ 禁止 ＋ 薬剤名 ＋ 見出し＝buildExamPrompt と同じ組み立て） ----
const page = fs.readFileSync(R + "/app/page.js", "utf8");
const tpl = page.match(/\{id:"soap-std",name:"📋 標準",prompt:`([\s\S]*?)`/)[1];
const forb = JSON.parse('"' + page.match(/const EXAM_FORBIDDEN_RULES="(.*?)";/)[1] + '"');
const PROMPT = tpl + forb + DRUG_NAME_PROMPT_RULES + DISEASE_HEADING_PROMPT_RULES;

// ---- 書き起こし（直近 DAYS 日の soap-std・読むだけ）。採用薬が出るもの 8 割・出ないもの 2 割を日付に散らして選ぶ ----
const since = new Date(Date.now() - DAYS * 864e5).toISOString();
const hdr = { apikey: SK, Authorization: `Bearer ${SK}` };
const recs = (await (await fetch(`${SB}/rest/v1/records?select=id,input_text,output_text,created_at&template=eq.soap-std&created_at=gte.${since}&order=created_at.desc&limit=400`, { headers: hdr })).json())
  .filter((r) => r.input_text && r.input_text.length >= 500 && r.input_text.length <= 3200 && r.output_text && r.output_text.length > 50);
const aliasRows = await (await fetch(`${SB}/rest/v1/disease_aliases?select=alias,canonical`, { headers: hdr })).json();
const aliasMap = Object.fromEntries(aliasRows.map((a) => [a.alias, a.canonical]));
const drugKeys = DRUG_MASTER.map((d) => ({ name: d.name, keys: [...new Set([d.name, ...(d.keys || [])].map(normalizePhonetic).filter((k) => k && k.length >= 3))] }));
const drugsIn = (t) => { const n = normalizePhonetic(t); return drugKeys.filter((d) => d.keys.some((k) => n.includes(k))); };
const withDrug = recs.filter((r) => drugsIn(r.input_text).length > 0);
const noDrug = recs.filter((r) => drugsIn(r.input_text).length === 0);
const pick = (arr, n) => Array.from({ length: Math.min(n, arr.length) }, (_, i) => arr[Math.floor((i * arr.length) / n)]);
const nDrug = Math.round(N * 0.8);
const set = [...pick(withDrug, nDrug), ...pick(noDrug, N - nDrug)];
console.log(`候補 ${recs.length}（薬あり ${withDrug.length}・なし ${noDrug.length}）→ ${set.length} 本・プロンプト ${PROMPT.length} 字・thinking ${THINKING}`);

// ---- 呼び出し（本番と同じ：ストリーミング・temperature 0.3・上限 8192） ----
async function run(model, text) {
  const t0 = Date.now();
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${key}&alt=sse`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system_instruction: { parts: [{ text: PROMPT }] }, contents: [{ parts: [{ text }] }], generationConfig: applyThinking({ temperature: 0.3, maxOutputTokens: 8192 }, model, THINKING) }),
  });
  if (!res.ok) return { err: `HTTP ${res.status}`, ms: Date.now() - t0 };
  const reader = res.body.getReader(); const dec = new TextDecoder();
  let buf = "", out = "", ttft = null, usage = null, fin = null, ver = null;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true }); const lines = buf.split("\n"); buf = lines.pop() || "";
    for (const l of lines) {
      if (!l.startsWith("data: ")) continue;
      try {
        const j = JSON.parse(l.slice(6)); if (j.usageMetadata) usage = j.usageMetadata; if (j.modelVersion) ver = j.modelVersion; if (j.candidates?.[0]?.finishReason) fin = j.candidates[0].finishReason;
        const c = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
        if (c) { if (ttft == null) ttft = Date.now() - t0; out += c; }
      } catch {}
    }
  }
  return { out, ttft, ms: Date.now() - t0, usage, fin, ver };
}

// ---- 採点 ----
const CAT_PARTS = Object.fromEntries(BODY_CATEGORY_MAP.map((c) => [c.category, c.parts]));
const SITE_ECZEMA = new Set(BODY_CATEGORY_MAP.map((c) => c.category + "湿疹"));
const anySite = (t) => BODY_CATEGORY_MAP.some((c) => c.parts.some((p) => t.includes(p)));
function score(out, transcript) {
  const heads = [...out.matchAll(/^#[ \t　]+(.+?)[ \t　]*$/gm)].map((m) => m[1].trim());
  const r = { headings: heads, heads: 0, ok: 0, bad: [], bare: 0, bareWithSite: 0, siteFab: [], flagged: 0, flaggedWords: [], omit: [], pItems: 0, pNoted: 0, notes: {} };
  for (const h0 of heads) {
    const c = toCanonicalDisease(h0, aliasMap); if (!c) continue;
    r.heads++;
    const h = h0.replace(/\(/g, "（").replace(/\)/g, "）");
    const inner = (h.match(/（([^（）]+)）/) || [])[1]?.trim();
    const outer = h.replace(/（[^（）]*）/g, "").trim();
    if (h === c || outer === c || inner === c || (c === ECZEMA_UNKNOWN_SITE && /^(湿疹|皮膚炎)$/.test(outer))) r.ok++; else r.bad.push(`${h0}→${c}`);
    if (c === ECZEMA_UNKNOWN_SITE) { r.bare++; if (anySite(transcript)) r.bareWithSite++; }
    if (SITE_ECZEMA.has(c)) { const cat = c.replace(/湿疹$/, ""); if (!CAT_PARTS[cat].some((p) => transcript.includes(p))) r.siteFab.push(c); }
  }
  r.grounding = gradeHeadingGrounding(out, transcript);
  const g = markUngroundedDrugs(out, transcript); r.flagged = g.flagged.length; r.flaggedWords = g.flagged;
  const nOut = normalizePhonetic(out);
  for (const d of drugsIn(transcript)) if (!d.keys.some((k) => nOut.includes(k))) r.omit.push(d.name);
  for (const m of out.matchAll(/^P[）)](.*)$/gm)) {
    const body = m[1].trim(); if (!body || /処方の言及なし/.test(body)) continue;
    for (const it of body.split(/[、,]/).map((s) => s.trim()).filter(Boolean)) {
      if (!/[ァ-ヶ]{2,}|[一-龯]{2,}(湯|散|錠)/.test(it)) continue;
      r.pItems++;
      const n = (it.match(/(新規|継続|中止|残薬あり|状態不明)/) || [])[1];
      if (n) { r.pNoted++; r.notes[n] = (r.notes[n] || 0) + 1; }
    }
  }
  return r;
}

const rows = [];
for (let i = 0; i < set.length; i++) {
  for (let k = 0; k < RUNS; k++) {
    const order = (i + k) % 2 === 0 ? MODELS : [...MODELS].reverse();
    for (const model of order) {
      const t = set[i].input_text;
      const x = await run(model, t);
      if (x.err) { rows.push({ i, k, model, err: x.err }); console.log(i, k, model, x.err); continue; }
      const u = x.usage || {}; const outTok = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      const cost = calcCost(model, u.promptTokenCount || 0, outTok, u.cachedContentTokenCount || 0);
      const s = score(x.out, t);
      rows.push({ i, k, model, ver: x.ver, fin: x.fin, ttft: x.ttft, ms: x.ms, inT: u.promptTokenCount, thoughts: u.thoughtsTokenCount || 0, outT: u.candidatesTokenCount, usd: cost.cost_usd, ...s });
      const G = s.grounding, L = (a) => (a.length ? "[" + a.map((u) => u.term).join(",") + "]" : "");
      console.log(i, k, model, `ttft=${x.ttft} 見出し${s.ok}/${s.heads} 病名${G.diseases}: 言っていない${G.ungrounded.length}${L(G.ungrounded)} 湿疹の包括名で根拠なし${G.ungroundedGeneric.length} 薬から${G.groundedByDrug.length} 表に無い${G.unknown.length}${L(G.unknown)} 部位捏造${s.siteFab.length} 疑${s.flagged} 漏${s.omit.length}`);
    }
  }
}

// ---- 集計 ----
const med = (a) => { a = [...a].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const p90 = (a) => { a = [...a].sort((x, y) => x - y); return a[Math.floor(a.length * 0.9)]; };
const summary = {};
for (const m of MODELS) {
  const r = rows.filter((x) => x.model === m && !x.err);
  const S = (f) => r.reduce((s, x) => s + f(x), 0);
  const notes = {}; r.forEach((x) => Object.entries(x.notes).forEach(([kk, v]) => (notes[kk] = (notes[kk] || 0) + v)));
  const ung = r.flatMap((x) => x.grounding.ungrounded.map((u) => `本${x.i}:${u.term}`));
  const unk = r.flatMap((x) => x.grounding.unknown.map((u) => `本${x.i}:${u.term}`));
  const gen = r.flatMap((x) => x.grounding.ungroundedGeneric.map((u) => `本${x.i}:${u.term}`));
  const byDrug = r.flatMap((x) => x.grounding.groundedByDrug.map((u) => `本${x.i}:${u.term}(${u.drug})`));
  const tally = (a) => Object.entries(a.reduce((mm, w) => ((mm[w] = (mm[w] || 0) + 1), mm), {})).map(([w, c]) => `${w}×${c}`);
  summary[m] = {
    n: r.length, errors: rows.filter((x) => x.model === m && x.err).length, versions: [...new Set(r.map((x) => x.ver))],
    heading_canonical: `${S((x) => x.ok)}/${S((x) => x.heads)}`,
    // 【言っていない病名】具体的な病名で、書き起こしに根拠の語も専用の薬も無いもの（ここが中心）
    disease_terms: S((x) => x.grounding.diseases), ungrounded: ung.length, ungrounded_list: tally(ung),
    ungrounded_generic: gen.length, ungrounded_generic_list: tally(gen), grounded_by_drug: byDrug.length, grounded_by_drug_list: tally(byDrug),
    not_in_table: unk.length, not_in_table_list: tally(unk),
    runs_with_ungrounded: r.filter((x) => x.grounding.ungrounded.length).length,
    symptom_headings: S((x) => x.grounding.symptoms),
    site_fabricated: S((x) => x.siteFab.length), bare_eczema: S((x) => x.bare),
    drug_suspect: S((x) => x.flagged), drug_omit: S((x) => x.omit.length), status_notes: `${S((x) => x.pNoted)}/${S((x) => x.pItems)}`, notes,
    ttft_ms: { median: med(r.map((x) => x.ttft)), p90: p90(r.map((x) => x.ttft)), max: Math.max(...r.map((x) => x.ttft)) },
    done_ms: { median: med(r.map((x) => x.ms)), p90: p90(r.map((x) => x.ms)) },
    tokens_avg: { input: Math.round(S((x) => x.inT) / r.length), thoughts: Math.round(S((x) => x.thoughts) / r.length), output: Math.round(S((x) => x.outT) / r.length) },
    usd_avg: +(S((x) => x.usd) / r.length).toFixed(5), finish: r.reduce((mm, x) => ((mm[x.fin] = (mm[x.fin] || 0) + 1), mm), {}),
  };
}
// OUT には数と見出し（病名）だけを書く。書き起こし・要約の本文は書かない
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), models: MODELS, runs: RUNS, thinking: THINKING, promptLen: PROMPT.length, lens: set.map((r) => r.input_text.length), summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
