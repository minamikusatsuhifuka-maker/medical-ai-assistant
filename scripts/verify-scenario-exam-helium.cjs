// 検証シナリオ: 診察の要約で「Gemini Helium」を選べる（指示書 gemini-helium §4・2026-12-19）。Helium の注意・Hydrogen の推奨の印（helium-followup §2）。実ブラウザ
//   既定は Gemini 4 Hydrogen のまま。設定 ▸ 要約AIモデル は Helium / Hydrogen / 3.8 の 3 つ。
//   mode=helium   … 設定で Helium を押すと共有の値に exam-helium を書く。Helium を選んだ端末の要約は Gemini Helium で作られる
//   mode=fallback … dev を GEMINI_TEST_FAIL_MODELS=gemini-helium で起動しておく → 要約は Hydrogen で作られ、
//                   見出しに「⚠ Gemini Helium が使えず Gemini 4 Hydrogen で生成」
// 実行: node scripts/verify-scenario-exam-helium.cjs <BASE_URL> [helium|fallback]
//   サーバーは要約のたびに本番の共有の値を読むので、この検証の dev はサーバー側の NEXT_PUBLIC_SUPABASE_URL を
//   届かない宛先（例 http://127.0.0.1:9）にして起動する（共有の値を読めない→端末の値で動く＝fail-open の経路）。
//   ブラウザ側の Supabase は全モック（app_settings も records も書かない）
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const MODE = process.argv[3] || "helium";
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }
const TEXT = "患者: 2週間前から首のあたりが痒くて、赤くなってきました。市販の薬を塗っていますが良くなりません。\n医師: 湿疹ですね。ステロイドの塗り薬を出しますので、1日2回、2週間塗ってください。保湿もしっかりしてください。";

async function terminal(browser, initLocal) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  await ctx.addInitScript(([init]) => { try { if (!sessionStorage.getItem("vexhe")) {
    localStorage.setItem("mk_autoCopySum", "0");
    if (init) localStorage.setItem("mk_summaryModel", init);
    sessionStorage.setItem("vexhe", "1"); } } catch {} }, [initLocal]);
  const settingWrites = [];
  await ctx.route(/\/rest\/v1\//, (r) => {
    const u = r.request().url(); const m = r.request().method();
    if (/\/rest\/v1\/app_settings/.test(u)) { if (m !== "GET") settingWrites.push(r.request().postData() || ""); return r.fulfill({ status: 200, contentType: "application/json", body: m === "GET" ? "[]" : "{}" }); }
    return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' });
  });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route("**/api/extract-*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  const sent = [];
  await ctx.route("**/api/summarize", async (r) => { try { sent.push(JSON.parse(r.request().postData()).model_preference); } catch {} await r.continue(); });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator('button[title="AIで要約する"]:visible').first().waitFor({ state: "visible", timeout: 30000 });
  await page.waitForTimeout(2000);
  return { ctx, page, errs, sent, settingWrites };
}
const openSettings = async (page) => { for (let k = 0; k < 6; k++) { await page.locator("button:visible").filter({ hasText: /^\s*⚙️\s*設定\s*$/ }).first().click().catch(() => {}); try { await page.getByText("🤖 要約AIモデル").first().waitFor({ state: "visible", timeout: 3000 }); return; } catch {} } throw new Error("設定を開けない"); };
const summarize = async (t) => {
  await t.page.locator("textarea:visible").first().fill(TEXT);
  const t0 = Date.now();
  await t.page.locator('button[title="AIで要約する"]:visible').first().click();
  await t.page.waitForFunction(() => /要約完了/.test(document.body.innerText), null, { timeout: 120000 });
  console.log("   完了まで", Date.now() - t0, "ms");
  await t.page.waitForTimeout(800);
};

(async () => {
  const browser = await pw.chromium.launch({ headless: true });
  try {
    if (MODE === "helium") {
      console.log("--- 設定: 3 択・既定は Hydrogen・Helium を押すと共有の値に書く ---");
      const a = await terminal(browser, null);
      await openSettings(a.page);
      const opts = await a.page.locator("[data-exam-model-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-exam-model-option")));
      assert(JSON.stringify(opts) === JSON.stringify(["exam-helium", "exam-hydrogen", "exam-3-8"]), `選択肢は Helium / Hydrogen / 3.8（${opts.join(",")}）`);
      assert(/いま: Gemini 4 Hydrogen（既定）/.test(await a.page.locator('[data-exam-model-status="1"]').first().innerText()), "既定は「いま: Gemini 4 Hydrogen（既定）」");
      // helium-followup §2: Helium の横に注意・Hydrogen に推奨の印
      const warn = a.page.locator('[data-exam-model-option="exam-helium"] [data-exam-model-warn="exam-helium"]');
      assert(await warn.count() === 1 && /検証用。会話にない病名を立てることがあります/.test(await warn.innerText()), "Helium の横に「⚠ 検証用。会話にない病名を立てることがあります」");
      assert(await a.page.locator('[data-exam-model-option="exam-hydrogen"] [data-exam-model-recommended="1"]').count() === 1 && await a.page.locator("[data-exam-model-recommended]").count() === 1, "推奨の印は Hydrogen だけ");
      assert(await a.page.locator("[data-exam-model-warn]").count() === 1, "注意が出るのは Helium だけ");
      await a.page.locator('[data-exam-model-option="exam-helium"]').click();
      await a.page.waitForTimeout(1500);
      assert(a.settingWrites.some((w) => w.includes("exam-helium")), "Helium を押すと共有の値（app_settings）に exam-helium を書く（モック）");
      assert(/いま: Gemini Helium/.test(await a.page.locator('[data-exam-model-status="1"]').first().innerText()), "設定は「いま: Gemini Helium」");
      assert(a.errs.length === 0, "pageerror ゼロ（設定）" + (a.errs.length ? ": " + a.errs.join(" | ") : ""));
      await a.ctx.close();

      console.log("--- Helium を選んだ端末の要約 ---");
      const t = await terminal(browser, "exam-helium");
      const next = await t.page.locator('[data-exam-model-next="1"]').first().innerText().catch(() => "");
      assert(/要約モデル: Gemini Helium/.test(next), `要約する前から見出しに「要約モデル: Gemini Helium」（${next.trim()}）`);
      await summarize(t);
      assert(await t.page.locator("span", { hasText: /^\s*Gemini Helium\s*$/ }).count() >= 1, "要約結果の見出しに「Gemini Helium」");
      assert(await t.page.locator('[data-exam-fallback="1"]').count() === 0, "切り替わりの注意は出ない");
      assert(t.sent.includes("exam-helium"), `送ったキーは exam-helium（${t.sent.join(",")}）`);
      assert(t.errs.length === 0, "pageerror ゼロ（要約）" + (t.errs.length ? ": " + t.errs.join(" | ") : ""));
      await t.ctx.close();
    } else {
      const t = await terminal(browser, "exam-helium");
      await summarize(t);
      const note = t.page.locator('[data-exam-fallback="1"]');
      assert(await note.count() === 1 && /Gemini Helium が使えず Gemini 4 Hydrogen で生成/.test(await note.innerText()), "見出しに「⚠ Gemini Helium が使えず Gemini 4 Hydrogen で生成」");
      assert(await t.page.locator("span", { hasText: /^\s*Gemini 4 Hydrogen\s*$/ }).count() >= 1, "使ったモデルの表示は Gemini 4 Hydrogen");
      assert(t.errs.length === 0, "pageerror ゼロ" + (t.errs.length ? ": " + t.errs.join(" | ") : ""));
      await t.ctx.close();
    }
    await browser.close();
    console.log(`✅ PASS（${MODE}・Supabase は全モック＝records も app_settings も書いていない）`);
    process.exit(0);
  } catch (e) { await browser.close().catch(() => {}); throw e; }
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
