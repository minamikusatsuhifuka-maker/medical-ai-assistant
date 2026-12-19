// 検証シナリオ: 要約のモデルが切り替わったとき、前のモデルの本文をつなげない（2026-12-19 record-contamination-fix §2）
// 実行: node scripts/verify-scenario-summary-model-switch.cjs <BASE_URL> <short|midfail>
//   dev は Gemini の応答を差し替えて起動しておく（NODE_OPTIONS=--import <gemini-mock.mjs> MOCK_MODE=short|midfail）
//     short   : Hydrogen・3.8 が「P）処方の言及なし」（9 字）だけ返す → 3.6 が本文（12/11 9:55 の再現）
//     midfail : Hydrogen が本文を 20 字ほど流したあとで切れる → 3.8 が本文（字数に関係なく捨てるか）
//   Supabase・利用ログ・処方の取り出しはモック（作成データなし）。/api/summarize は本物（dev のサーバー）
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const MODE = process.argv[3] || "short";
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }

(async () => {
  const browser = await pw.chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const inserts = [];
  await ctx.route(/\/rest\/v1\//, (r) => {
    const m = r.request().method();
    if (m === "POST" && /\/records/.test(r.request().url())) { try { inserts.push(JSON.parse(r.request().postData() || "{}")); } catch { inserts.push({}); } }
    return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' });
  });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route("**/api/extract-*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  // サーバーが送るもの（画面とは別に、同じ dev のサーバーへ直接問い合わせて読む）
  const events = [];
  {
    const r = await fetch(BASE + "/api/summarize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "足の指の間がかゆいです。水虫かもしれません。ルリコンを塗っておきましょう。", mode: "gemini", prompt: "要約してください", model_preference: "exam-hydrogen", stream: true }) });
    const t = await r.text();
    for (const l of t.split("\n")) if (l.startsWith("data: ")) { try { events.push(JSON.parse(l.slice(6))); } catch {} }
  }
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  const ta = page.locator('textarea[placeholder*="録音ボタン"]').first();
  await ta.waitFor({ timeout: 30000 });
  await page.waitForTimeout(2000);
  await ta.fill("足の指の間がかゆいです。水虫かもしれません。ルリコンを塗っておきましょう。");
  await page.getByRole("button", { name: "⚡ 要約" }).click();
  await page.waitForTimeout(8000);
  const all = await page.evaluate(() => [...document.querySelectorAll("textarea")].map((x) => x.value).join("|"));
  const chunks = events.filter((e) => e.chunk).map((e) => `${e.model}:${e.chunk.length}字`);
  const resets = events.filter((e) => e.reset).map((e) => `${e.model}:${e.reason}`);
  console.log(`   [${MODE}] サーバーが送った本文: ${JSON.stringify(chunks)}・作り直しの合図: ${JSON.stringify(resets)}`);
  console.log("   保存した要約:", JSON.stringify(inserts.map((x) => x.output_text)));
  if (MODE === "short") {
    assert(!events.some((e) => e.chunk && e.chunk.includes("処方の言及なし")), "サーバーは 10 字以下で終わったモデルの断片を送らない");
    assert(!all.includes("処方の言及なし"), "画面に前のモデルの断片が出ない");
    assert(all.includes("最後のモデルの本文"), "切り替わった先のモデルの本文が出る");
    assert(inserts.length === 1 && !inserts[0].output_text.includes("処方の言及なし") && inserts[0].output_text.startsWith("# 足白癬"), "保存する要約に前のモデルの断片が混ざらない");
  } else {
    assert(resets.length === 1, "途中で切れたモデルの分は、サーバーが作り直しの合図を送る");
    assert(!all.includes("前のモデルの本文"), "途中まで流れた前のモデルの本文（字数に関係なく）は画面から消える");
    assert(all.includes("最後のモデルの本文"), "切り替わった先のモデルの本文が出る");
    assert(inserts.length === 1 && !inserts[0].output_text.includes("前のモデルの本文") && inserts[0].output_text.startsWith("# 足白癬"), "保存する要約に前のモデルの本文が混ざらない");
  }
  assert(pageErrors.length === 0, "pageerror ゼロ" + (pageErrors.length ? ": " + pageErrors.join(" | ") : ""));
  await browser.close();
  console.log("✅ PASS（Gemini は dev で差し替え・Supabase・利用ログはモック＝作成データなし）");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
