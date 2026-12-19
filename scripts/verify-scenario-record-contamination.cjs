// 検証シナリオ: 前の患者の書き起こし・要約が次の記録に入らない（2026-12-19 record-contamination-fix §1）
// 実行: node scripts/verify-scenario-record-contamination.cjs <BASE_URL> <音声wav>
//   wav は擬似マイクに流す日本語音声（例: macOS `say -v Kyoko -o x.aiff ...` → afconvert -f WAVE -d LEI16@48000）
//   /api/transcribe・/api/summarize はモック（応答をわざと遅らせる）。Supabase・その他APIも全モック（作成データなし）
//
// A. 12/11 9:55 の再現: 録音中に ⚡要約 → 最終チャンクと要約の応答が届く前に「次へ」
//    → 最終チャンクの文字も要約も、次の記録の欄に入らない・要約付きの保存をしない・要約を流し直さない
// B. 録音を続けたまま「次へ」: 送ったチャンクの応答が「次へ」のあとに届く／切り替えをまたいで録ったチャンク
//    → どちらも次の記録に入らない。切り替えのあとに録り始めたチャンクは入る
// C. 議事録: 送ったチャンクの応答が届く前に「保存せずに次へ」→ そのチャンクも、リセットで止めた最後のチャンクも新しい議事録の欄に入らない
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const WAV = process.argv[3];
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup(browser, { delayOf }) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, permissions: ["microphone"] });
  const inserts = [];
  const drops = [];
  const sums = [];
  const nextRec = [];
  await ctx.route(/\/rest\/v1\//, (r) => {
    const m = r.request().method();
    if (m === "POST" && /\/records/.test(r.request().url())) { try { inserts.push(JSON.parse(r.request().postData() || "{}")); } catch { inserts.push({}); } }
    return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' });
  });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => { try { const b = JSON.parse(r.request().postData() || "{}"); if (b.context === "stale-record-drop") drops.push(b.request_meta); if (b.context === "exam-next-while-recording") nextRec.push(b.request_meta); } catch {} r.fulfill({ status: 200, body: "{}" }); });
  await ctx.route("**/api/extract-*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await ctx.route("**/api/summarize", async (r) => {
    let body = {}; try { body = JSON.parse(r.request().postData() || "{}"); } catch {}
    sums.push(body.text || "");
    await sleep(4000);
    r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ chunk: "S）前の患者の要約", model: "m" })}\n\ndata: ${JSON.stringify({ done: true, model: "m" })}\n\n` }).catch(() => {});
  });
  let nT = 0;
  await ctx.route("**/api/transcribe", async (r) => {
    const n = ++nT;
    const d = delayOf(n);
    if (d) await sleep(d);
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ text: `チャンク${n}番の言葉です。腕のかゆみが続いています。` }) }).catch(() => {});
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  const ta = page.locator('textarea[placeholder*="録音ボタン"]').first();
  await ta.waitFor({ timeout: 30000 });
  const rec = page.locator('button[title="録音開始 / 停止"]').first();
  const startRec = async () => { for (let i = 0; i < 10; i++) { await rec.click(); await page.waitForTimeout(1500); if (await page.getByText(/録音中/).count()) return; } throw new Error("録音が始まらない"); };
  const next = () => page.getByRole("button", { name: /次へ/ }).first().click();
  return { ctx, page, ta, rec, startRec, next, inserts, drops, sums, nextRec, pageErrors, nT: () => nT };
}

(async () => {
  if (!WAV) throw new Error("音声wavのパスを第2引数に指定してください");
  const browser = await pw.chromium.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + WAV] });

  console.log("A. 録音中に ⚡要約 → 応答の前に「次へ」（12/11 9:55 の再現）");
  {
    // 2 本目（＝⚡要約で送る最終チャンク）だけ 6 秒遅らせる
    const t = await setup(browser, { delayOf: (n) => (n === 2 ? 6000 : 0) });
    await t.startRec();
    await t.page.waitForTimeout(11500); // 1 本目が欄に入る
    assert((await t.ta.inputValue()).includes("チャンク1番"), "1 本目は今の記録の欄に入る");
    await t.page.getByRole("button", { name: "⚡ 要約" }).click();
    await t.page.waitForTimeout(1500); // 最終チャンクを送り、要約（4 秒）が走っている間に
    await t.next();
    assert((await t.page.locator("[data-next-while-rec-note]").count()) === 0 && t.nextRec.length === 0, "⚡要約で録音を止めてからの「次へ」では「録音を続けたまま」の表示は出ない");
    await t.page.waitForTimeout(12000);
    const v = await t.ta.inputValue();
    const out = await t.page.evaluate(() => [...document.querySelectorAll("textarea")].map((x) => x.value).join("|"));
    console.log("   次の記録の欄:", JSON.stringify(v), "・要約の呼び出し", t.sums.length, "回・保存", t.inserts.map((x) => (x.output_text || "").slice(0, 12)));
    assert(!v.includes("チャンク2番"), "遅れて届いた最終チャンクは次の記録の欄に入らない");
    assert(!out.includes("前の患者の要約"), "前の患者の要約は次の記録の画面に出ない");
    assert(t.sums.length === 1, `最終チャンクで要約を流し直さない（要約の呼び出し ${t.sums.length} 回）`);
    assert(t.inserts.every((x) => !(x.output_text || "").includes("前の患者の要約")), "前の患者の要約を保存しない（次の患者の名前で保存されない）");
    const rules = t.drops.map((d) => d.rule);
    console.log("   捨てた記録:", JSON.stringify(t.drops));
    assert(rules.includes("exam-final-late") && rules.includes("exam-summary-late"), "捨てたことを記録する（exam-final-late・exam-summary-late）");
    assert(t.drops.every((d) => Object.values(d).every((x) => typeof x !== "string" || !/チャンク|かゆみ/.test(x))), "記録に本文を残さない（決まりの名前と文字数だけ）");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.rec.click().catch(() => {});
    await t.ctx.close();
  }

  console.log("B. 録音を続けたまま「次へ」");
  {
    // 2 本目だけ 5 秒遅らせる。2 本目を送った直後に「次へ」
    const t = await setup(browser, { delayOf: (n) => (n === 2 ? 5000 : 0) });
    await t.startRec();
    for (let i = 0; i < 300 && t.nT() < 2; i++) await t.page.waitForTimeout(100);
    await t.page.waitForTimeout(800);
    await t.next(); // 1 本目は前の記録として保存される。2 本目の応答はこのあと届く
    const note = t.page.locator("[data-next-while-rec-note]");
    await note.waitFor({ timeout: 3000 });
    assert((await note.innerText()).includes("録音を続けたまま切り替えました。最初の約10秒は書き起こし欄の上に分けて出します"), "録音したまま「次へ」→ 短い表示が出る（past-records-decision §2）");
    await t.page.waitForTimeout(500);
    assert(t.nextRec.length === 1, "回数を数えるため利用ログに 1 回残す（本文なし）");
    await t.page.waitForTimeout(6500);
    assert((await note.count()) === 0, "表示は数秒で消える");
    for (let i = 0; i < 400 && t.nT() < 4; i++) await t.page.waitForTimeout(100);
    await t.page.waitForTimeout(3000);
    const v = await t.ta.inputValue();
    console.log("   次の記録の欄:", JSON.stringify(v));
    console.log("   捨てた記録:", JSON.stringify(t.drops));
    assert(!v.includes("チャンク1番"), "前の記録の 1 本目は次の記録に残らない");
    assert(!v.includes("チャンク2番"), "「次へ」のあとに届いた 2 本目（前の記録のもの）は次の記録に入らない");
    assert(!v.includes("チャンク3番"), "切り替えをまたいで録った 3 本目は本文に入らない");
    const box = t.page.locator("[data-straddle-box]");
    assert((await box.count()) === 1 && (await box.innerText()).includes("チャンク3番") && (await box.innerText()).includes("前の診察の終わりが混ざっている可能性があります"), "3 本目は捨てずに、見出し付きで書き起こし欄の上に分けて出す（records-approval-and-boundary §2-1）");
    assert(!(await box.innerText()).includes("チャンク2番"), "「次へ」の前に録り終えた 2 本目は、分けた欄にも入らない（前の患者のもの）");
    assert(v.includes("チャンク4番"), "切り替えのあとに録り始めた 4 本目は次の記録に入る");
    const rules = t.drops.map((d) => d.rule);
    assert(rules.includes("exam-chunk-late") && rules.includes("exam-chunk-straddle-kept"), "記録する（捨てた exam-chunk-late・分けた exam-chunk-straddle-kept）");
    // 要約: 分けた欄は入力に渡さない
    await t.rec.click().catch(() => {});
    await t.page.waitForTimeout(2500);
    const nSum = t.sums.length;
    await t.page.locator('button[title="AIで要約する"]').last().click().catch(() => {});
    for (let i = 0; i < 100 && t.sums.length === nSum; i++) await t.page.waitForTimeout(100);
    const sumText = t.sums[t.sums.length - 1] || "";
    assert(t.sums.length > nSum && sumText.includes("チャンク4番") && !sumText.includes("チャンク3番"), "要約の入力に分けた欄は入らない");
    await t.page.waitForTimeout(6000);
    const ins2 = t.inserts[t.inserts.length - 1] || {};
    assert(t.inserts.length === 2 && (ins2.input_text || "").startsWith("【⚠ 前の診察の終わりが混ざっている可能性があります（要約には含めていません）】") && (ins2.input_text || "").includes("チャンク3番") && (ins2.input_text || "").includes("【ここまで】"), "保存すると、分けた欄は印を付けて書き起こしの先頭に残る");
    // 次へ → 欄は空。削除ボタンの確かめは D で
    await t.next();
    await t.page.waitForTimeout(1500);
    assert((await box.count()) === 0, "「次へ」で分けた欄は空になる");
    assert((t.inserts[0].input_text || "").includes("チャンク1番") && !(t.inserts[0].input_text || "").includes("チャンク2番") && !(t.inserts[0].input_text || "").includes("【⚠"), "前の記録は 1 本目だけで保存される（書き起こしのみ・印なし）");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  console.log("D. 分けた欄の 🗑 削除");
  {
    const t = await setup(browser, { delayOf: () => 0 });
    await t.startRec();
    for (let i = 0; i < 300 && t.nT() < 1; i++) await t.page.waitForTimeout(100);
    await t.page.waitForTimeout(3000);
    await t.next(); // 録音中の 2 本目が切り替えをまたぐ
    const box = t.page.locator("[data-straddle-box]");
    await box.waitFor({ timeout: 15000 });
    await t.page.locator("[data-straddle-del]").click();
    await t.page.waitForTimeout(300);
    assert((await box.count()) === 0, "🗑 削除をワンタップで欄が消える");
    await t.rec.click().catch(() => {});
    await t.page.waitForTimeout(2500);
    const before = t.inserts.length;
    await t.next();
    await t.page.waitForTimeout(2500);
    const last = t.inserts[t.inserts.length - 1] || {};
    assert(t.inserts.length === before || !(last.input_text || "").includes("【⚠"), "消したあとに保存しても印は付かない");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  console.log("C. 議事録: 応答が届く前に「保存せずに次へ」");
  {
    const t = await setup(browser, { delayOf: (n) => (n === 1 ? 5000 : 0) });
    t.page.on("dialog", (d) => d.accept());
    const mta = t.page.locator('textarea[placeholder="録音開始すると自動で書き起こされます。手動入力も可能です。"]');
    const vis = (label) => t.page.locator("button:visible", { hasText: label });
    for (let i = 0; i < 6; i++) { await vis("議事録").first().click(); try { await mta.waitFor({ state: "visible", timeout: 3000 }); break; } catch {} }
    await vis("🎙 録音開始").first().click();
    await t.page.getByText("● 録音中").waitFor();
    for (let i = 0; i < 300 && t.nT() < 1; i++) await t.page.waitForTimeout(100);
    // 10 秒ごとの録り直しの切れ目では一時停止が効かないので、効くまで押す（録音コアの動きのまま）
    for (let i = 0; i < 8; i++) { await vis("⏸ 一時停止").first().click().catch(() => {}); try { await t.page.getByText("⏸ 一時停止中").waitFor({ timeout: 800 }); break; } catch {} }
    await t.page.getByText("⏸ 一時停止中").waitFor();
    await vis("🗑 保存せずに次へ").first().click();
    await t.page.waitForTimeout(7000);
    const v = await mta.inputValue();
    console.log("   新しい議事録の欄:", JSON.stringify(v), "・捨てた記録:", JSON.stringify(t.drops));
    assert(!v.includes("チャンク1番"), "「次へ」の前に送ったチャンクは新しい議事録の欄に入らない");
    assert(!/チャンク\d+番/.test(v), "リセットで止めた最後のチャンク（リセットのあとに送られる）も入らない");
    assert(t.drops.some((d) => d.rule === "minutes-chunk-late"), "捨てたことを記録する（minutes-chunk-late）");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  await browser.close();
  console.log("✅ 全シナリオ PASS（Supabase・APIは全モック＝作成データなし）");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
