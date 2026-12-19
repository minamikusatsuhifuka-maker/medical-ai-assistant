// 2026-12-19: 共通の先頭は Gemini Helium・診察の選択肢は Helium / Hydrogen（既定）/ 3.8 の 3 つ（gemini-helium §3・§4）
// 2026-11-14: 共通の順番の先頭が gemini-4-hydrogen になったので、期待する表示を「Gemini 4 Hydrogen」に直した（内部キー gemini-3-8-flash は不変）
// 検証シナリオ: モデル名の表示（§2・§5）。診察の要約の選択肢は「Gemini 4 Hydrogen」（既定）と「Gemini 3.8 Flash」（2026-11-15 exam-to-hydrogen）。
// 比較ボタンは「Helium/4/3.6」（2026-11-15 three-way-compare で 3 列・2026-12-19 gemini-helium §5 で中身を入れ替え。3 列の中身は verify-scenario-exam-compare.cjs）。説明資料・タスク管理の見出しは生成前は共通の先頭（Gemini 4 Hydrogen）。古い「3.7」「3.5 ✨最新」が出ない（実ブラウザ）
// 実行: node scripts/verify-scenario-model-display.cjs <BASE_URL> [ab]
//   ab を付けると診察の「⚖ Helium/4/3.6 比較」を本物の API で実行し、3 列とも完了することも確かめる（records は作らない＝Supabase は全モック）
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const RUN_AB = process.argv[3] === "ab";
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }
const EXAM = "2週間前から首のあたりが痒くて赤くなってきました。市販の薬を塗っていますが良くなりません。湿疹ですね。リンデロンVG軟膏を1日2回、2週間塗ってください。かゆみが強いのでビラノア錠20mgを1日1回、14日分出します。";

(async () => {
  const browser = await pw.chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("mk_topMenuVisible", JSON.stringify(["hist", "settings", "doc", "minutes", "tasks"])); } catch {} });
  await ctx.route(/\/rest\/v1\//, (r) => { const m = r.request().method(); return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '[{"id":"verify-x"}]' }); });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route("**/api/extract-*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  const ab = page.locator("button:visible", { hasText: "比較" }).filter({ hasText: "⚖" });
  await ab.first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);

  console.log("--- 診察の画面 ---");
  const abText = await ab.first().innerText();
  assert(abText.includes("Helium/4/3.6") && !abText.includes("3.7"), `比較ボタンは「${abText.trim()}」（2026-12-19 gemini-helium §5・3.7 の表示なし）`);
  const top = await page.locator("body").innerText();
  assert(!/3\.6 \/ 3\.7|3\.6\/3\.7/.test(top), "「3.6 / 3.7」の表示が無い");
  if (RUN_AB) {
    await page.locator('textarea[placeholder*="録音ボタン"]').first().fill(EXAM);
    await ab.first().click();
    await page.waitForFunction(() => /⚖ Helium\/4\/3\.6 比較/.test(document.body.innerText) && !/比較（実行中）/.test(document.body.innerText), null, { timeout: 180000 });
    const t = await page.locator("body").innerText();
    assert(/⚖ Helium\/4\/3\.6 比較/.test(t), "比較の見出しは「⚖ Helium/4/3.6 比較」");
    assert(t.includes("Gemini Helium") && t.includes("Gemini 4 Hydrogen") && t.includes("Gemini 3.6 Flash"), "3 列の名前は Gemini Helium・Gemini 4 Hydrogen・Gemini 3.6 Flash");
  }

  console.log("--- 設定（診察の要約AIモデル）---");
  for (let k = 0; k < 6; k++) { await page.locator("button:visible").filter({ hasText: /^\s*⚙️\s*設定\s*$/ }).first().click().catch(() => {}); try { await page.getByText("🤖 要約AIモデル").first().waitFor({ timeout: 3000 }); break; } catch {} }
  const card = page.locator("div", { has: page.getByText("🤖 要約AIモデル") }).last();
  const ct = await card.innerText();
  console.log("   要約AIモデル:", JSON.stringify(ct.slice(0, 160)));
  assert(await card.locator("[data-exam-model-option]").count() === 3 && ct.includes("Gemini Helium") && ct.includes("Gemini 4 Hydrogen") && ct.includes("Gemini 3.8 Flash") && !ct.includes("3.6 Flash ✨") && !ct.includes("3.7"), "診察の選択肢は「Gemini Helium」「Gemini 4 Hydrogen」「Gemini 3.8 Flash」の 3 つ（2026-12-19 gemini-helium §4・3.7 の表示なし）");
  assert(/いま: Gemini 4 Hydrogen/.test(ct), "既定（共有の値が無いとき）は Gemini 4 Hydrogen のまま");
  const st = await page.locator("body").innerText();
  assert(!/3\.5 Flash ✨|最新・超高速/.test(st), "「3.5 Flash ✨最新」が無い");
  // 案内・フッター（help / about の画面）は共通部品から出す。ソースに固定の「3.6 / 3.7」が残っていないことで確かめる
  const src = require("fs").readFileSync(require("path").join(__dirname, "../app/page.js"), "utf8");
  assert(!/Gemini 3\.6 \/ 3\.7|3\.6\/3\.7 比較|3\.6 と 3\.7/.test(src), "page.js に固定の「3.6 / 3.7」が残っていない（案内・フッター・比較）");
  assert(await page.evaluate(() => localStorage.getItem("mk_summaryModel") || "gemini") === "gemini", "診察の既定（gemini＝3.6 先頭）は変わっていない");

  console.log("--- 説明資料・タスク管理の見出し ---");
  for (const [label, h] of [["資料作成", "📄 説明資料の作成"], ["タスク", "✅ タスク管理"]]) {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    for (let k = 0; k < 6; k++) { await page.locator("button:visible").filter({ hasText: new RegExp(`^\\s*\\S+\\s*${label}\\s*$`) }).first().click().catch(() => {}); try { await page.getByText(h).first().waitFor({ timeout: 3000 }); break; } catch {} }
    const head = await page.locator("h2", { hasText: h }).locator("xpath=..").innerText();
    console.log(`   ${h}:`, JSON.stringify(head.slice(0, 80)));
    assert(head.includes("Gemini Helium") && !head.includes("3.7"), `${h} の横は生成前 Gemini Helium（共通の先頭・固定の 3.7 なし）`);
  }
  assert(errs.length === 0, "pageerror ゼロ" + (errs.length ? ": " + errs.join(" | ") : ""));
  await browser.close();
  console.log("✅ PASS（Supabase は全モック＝records は作っていない）");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
