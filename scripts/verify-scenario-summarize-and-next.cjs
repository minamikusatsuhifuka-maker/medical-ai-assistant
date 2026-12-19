// 検証シナリオ: 「⚡要約して次へ」（2026-12-19 summarize-and-next-button）
// 実行: node scripts/verify-scenario-summarize-and-next.cjs <BASE_URL> <音声wav>
//   /api/transcribe・/api/summarize・/api/extract-rx・Supabase はすべてモック（作成データなし）。クリップボードは書き込みを横取りして記録する
//
// 1. 録音中に押す → 要約 → 保存 → 処方の取り出し → コピー → 切り替え の順（時刻を実測）。前の患者の内容は次の記録に入らない・またぎの枠も「録音したまま」の案内も出ない
// 2. 要約を失敗させる → 切り替わらない・失敗が出る・保存しない
// 3. 保存を失敗させる → 切り替わらない
// 4. 連打 → 要約も保存も 1 回だけ
// 5. 録音していない状態（手入力）で押す → 要約して切り替わる
// 6. コピーを失敗させる → 手動コピーの小窓。「コピーしたので次へ」を押すまで切り替わらない（6b: 閉じただけでは切り替わらない）
//    コピーの中身が別の要約のときに止まることは scripts/verify-sum-next-decision.mjs で確かめる（画面からは作れない）
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const WAV = process.argv[3];
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SUMMARY = "# 体部湿疹\nS）腕のかゆみ\nO）紅斑\nA）湿疹\nP）外用継続";

async function setup(browser, { sumFail = false, saveFail = false, copyFail = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, permissions: ["microphone"] });
  const ev = { sumCalls: 0, sumDone: [], inserts: [], rxDone: [], logs: [] };
  if (copyFail) await ctx.addInitScript(() => { window.__copyFail = true; });
  await ctx.addInitScript(() => {
    window.__clip = [];
    if (window.__copyFail) { try { document.execCommand = () => false; } catch {} }
    window.__switchAt = null;
    try { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { if (window.__copyFail) throw new DOMException("検証のための拒否", "NotAllowedError"); window.__clip.push({ t: String(t), at: Date.now() }); }, readText: async () => "" } }); } catch {}
  });
  await ctx.route(/\/rest\/v1\//, async (r) => {
    const m = r.request().method();
    if (m === "POST" && /\/records/.test(r.request().url())) {
      let b = {}; try { b = JSON.parse(r.request().postData() || "{}"); } catch {}
      await sleep(800);
      ev.inserts.push({ ...b, at: Date.now() });
      if (saveFail) return r.fulfill({ status: 500, contentType: "application/json", body: '{"message":"verify-fail"}' });
      return r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' });
    }
    return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' });
  });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => { try { ev.logs.push(JSON.parse(r.request().postData() || "{}").context); } catch {} r.fulfill({ status: 200, body: "{}" }); });
  // Playwright は後に登録したものが先に効く。extract-rx（遅らせて完了時刻を取る）を後に置く
  await ctx.route("**/api/extract-*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await ctx.route("**/api/extract-rx", async (r) => { await sleep(1500); ev.rxDone.push(Date.now()); r.fulfill({ status: 200, contentType: "application/json", body: '{"items":[]}' }); });
  await ctx.route("**/api/summarize", async (r) => {
    ev.sumCalls++;
    await sleep(2000);
    const body = sumFail
      ? `data: ${JSON.stringify({ error: "検証のための失敗" })}\n\n`
      : `data: ${JSON.stringify({ chunk: SUMMARY, model: "m" })}\n\ndata: ${JSON.stringify({ done: true, model: "m" })}\n\n`;
    ev.sumDone.push(Date.now());
    r.fulfill({ status: 200, contentType: "text/event-stream", body }).catch(() => {});
  });
  let nT = 0;
  await ctx.route("**/api/transcribe", (r) => { const n = ++nT; r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ text: `前の患者のチャンク${n}番です。腕のかゆみが続いています。` }) }); });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  const ta = page.locator('textarea[placeholder*="録音ボタン"]').first();
  await ta.waitFor({ timeout: 30000 });
  const rec = page.locator('button[title="録音開始 / 停止"]').first();
  const startRec = async () => { for (let i = 0; i < 6; i++) { await rec.click(); /* 始まるのが遅いときにもう一度押すと止めてしまうので、押したら最大 6 秒待つ */ for (let j = 0; j < 30; j++) { await page.waitForTimeout(200); if (await page.getByText(/録音中/).count()) return; } } throw new Error("録音が始まらない"); };
  const btn = page.locator("[data-sum-next]");
  // 切り替わった瞬間（書き起こし欄が空になった時刻）を記録する
  const watchSwitch = () => page.evaluate(() => { const ta = document.querySelector('textarea[placeholder*="録音ボタン"]'); const id = setInterval(() => { if (ta && ta.value === "" && !window.__switchAt) { window.__switchAt = Date.now(); clearInterval(id); } }, 20); });
  const clip = () => page.evaluate(() => window.__clip);
  // 本番は画面の準備（hydration）が遅く、早く入れた文字が消えることがある。ボタンが押せるまで入れ直す
  const fill = async (text) => { for (let i = 0; i < 20; i++) { await ta.fill(""); await ta.fill(text); /* 同じ文字を入れ直しても React は変化と見ないので、いったん空にする */ await page.waitForTimeout(500); if ((await ta.inputValue()) === text && !(await btn.isDisabled())) return; } throw new Error("入力が反映されない: 欄 " + (await ta.inputValue()).length + " 字・ボタン " + (await btn.isDisabled() ? "押せない " : "押せる ") + JSON.stringify(await page.evaluate(() => { const b = document.querySelector("[data-sum-next]"); const sb = [...document.querySelectorAll("button[title=\"AIで要約する\"]")].pop(); const nx = [...document.querySelectorAll("button[title=\"次の患者へ\"]")].pop(); return (b && b.nextElementSibling ? b.nextElementSibling.textContent : "") + "｜要約ボタン " + (sb && sb.disabled) + "｜次へ " + (nx && nx.disabled) + "｜" + document.body.innerText.slice(0, 0); }))); };
  return { ctx, page, ta, rec, startRec, btn, ev, pageErrors, watchSwitch, clip, fill, nT: () => nT };
}

(async () => {
  if (!WAV) throw new Error("音声wavのパスを第2引数に指定してください");
  const browser = await pw.chromium.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + WAV] });

  console.log("1. 録音中に「⚡要約して次へ」");
  {
    const t = await setup(browser);
    await t.startRec();
    await t.page.waitForTimeout(11500);
    assert((await t.ta.inputValue()).includes("チャンク1番"), "1 本目が欄に入っている");
    await t.watchSwitch();
    const t0 = Date.now();
    await t.btn.click();
    await t.page.waitForTimeout(300);
    const stages = new Set();
    for (let i = 0; i < 300; i++) { const s = await t.page.evaluate(() => { const b = document.querySelector("[data-sum-next]"); const f = b && b.nextElementSibling; return f ? f.textContent : ""; }); if (s) stages.add(s); if (await t.page.evaluate(() => window.__switchAt)) break; await t.page.waitForTimeout(50); }
    await t.page.waitForTimeout(1500);
    const sw = await t.page.evaluate(() => window.__switchAt);
    const cl = await t.clip();
    const ins = t.ev.inserts.filter((x) => x.output_text && !String(x.output_text).startsWith("（書き起こしのみ"));
    const sumAt = t.ev.sumDone[0], saveAt = ins[0] && ins[0].at, rxAt = t.ev.rxDone[0], clipAt = cl.length ? cl[cl.length - 1].at : null;
    const rel = (x) => (x ? ((x - t0) / 1000).toFixed(2) + " 秒" : "なし");
    console.log(`   実測（押してから）: 要約の応答 ${rel(sumAt)} → 保存 ${rel(saveAt)} → 処方の取り出し ${rel(rxAt)} → コピー ${rel(clipAt)} → 切り替え ${rel(sw)}`);
    console.log("   表示の段階:", [...stages].join(" ／ "));
    assert(sumAt && saveAt && rxAt && clipAt && sw && sumAt <= saveAt && saveAt <= rxAt + 1 && saveAt <= clipAt && rxAt <= sw && clipAt <= sw, "要約 → 保存 → 処方 → コピー → 切り替え の順");
    assert([...stages].some((s) => s.includes("要約中")) && [...stages].some((s) => s.includes("保存中")), "進行中の段階が出る（要約中 → 保存中 …）");
    assert(t.ev.sumCalls === 1 && ins.length === 1 && t.ev.inserts.length === 1, "要約 1 回・保存 1 回（書き起こしのみの重複保存なし）");
    assert(String(ins[0].output_text).includes("体部湿疹") && String(ins[0].input_text).includes("チャンク1番"), "保存は前の患者の書き起こしと要約");
    assert(cl.length >= 1 && cl[cl.length - 1].t.includes("体部湿疹"), "コピーされたのはこの患者の要約");
    assert((await t.ta.inputValue()) === "", "切り替え後の書き起こし欄は空");
    const outTxt = await t.page.evaluate(() => document.body.innerText);
    assert(!/S）腕のかゆみ/.test(outTxt.split("要約結果")[1] || ""), "切り替え後の要約欄に前の患者の要約がない");
    assert((await t.page.locator("[data-straddle-box]").count()) === 0 && (await t.page.locator("[data-next-while-rec-note]").count()) === 0 && !t.ev.logs.includes("exam-next-while-recording"), "またぎの枠・「録音したまま」の案内は出ない（録音は止まっている）");
    await t.page.waitForTimeout(12000);
    assert((await t.ta.inputValue()) === "" && t.nT() <= 2, "切り替え後に録音は再開していない・前の内容は入らない");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  for (const [title, opt, why] of [["2. 要約を失敗させる", { sumFail: true }, "要約"], ["3. 保存を失敗させる", { saveFail: true }, "保存"]]) {
    console.log(title);
    const t = await setup(browser, opt);
    const text = "腕のかゆみが二週間続いています。夜に強くなります。前回の塗り薬は効きました。";
    await t.fill(text);
    await t.btn.click();
    await t.page.waitForTimeout(7000);
    assert((await t.ta.inputValue()) === text, `${why}が失敗 → 切り替わらない（書き起こしはそのまま）`);
    const fb = await t.page.evaluate(() => { const b = document.querySelector("[data-sum-next]"); const f = b && b.nextElementSibling; return f ? f.textContent : ""; });
    console.log("   表示:", fb);
    assert(fb.includes("切り替えていません"), "画面に失敗が出る");
    if (opt.sumFail) assert(t.ev.inserts.length === 0, "保存しない");
    assert(!(await t.btn.isDisabled()), "失敗のあとはもう一度押せる");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  console.log("4. 連打");
  {
    const t = await setup(browser);
    await t.fill("腕のかゆみが二週間続いています。夜に強くなります。前回の塗り薬は効きました。");
    await t.btn.click({ clickCount: 3 });
    await t.btn.click({ force: true }).catch(() => {});
    await t.btn.dispatchEvent("click").catch(() => {});
    await t.page.waitForTimeout(9000);
    assert(t.ev.sumCalls === 1 && t.ev.inserts.length === 1, `要約 1 回・保存 1 回（要約 ${t.ev.sumCalls}・保存 ${t.ev.inserts.length}）`);
    assert((await t.ta.inputValue()) === "", "切り替わっている");
    assert(t.pageErrors.length === 0, "pageerror ゼロ");
    await t.ctx.close();
  }

  console.log("5. 録音していない状態（手入力）で押す");
  {
    const t = await setup(browser);
    await t.fill("腕のかゆみが二週間続いています。夜に強くなります。前回の塗り薬は効きました。");
    await t.watchSwitch();
    await t.btn.click();
    await t.page.waitForTimeout(9000);
    assert((await t.page.evaluate(() => window.__switchAt)) && (await t.ta.inputValue()) === "", "要約して切り替わる");
    assert(t.ev.inserts.length === 1 && String(t.ev.inserts[0].output_text).includes("体部湿疹"), "要約付きで 1 回保存");
    assert(t.pageErrors.length === 0, "pageerror ゼロ");
    await t.ctx.close();
  }

  console.log("6. コピーを失敗させる（summarize-next-adjust §1）");
  {
    const t = await setup(browser, { copyFail: true });
    await t.fill("腕のかゆみが二週間続いています。夜に強くなります。前回の塗り薬は効きました。");
    await t.btn.click();
    const box = t.page.locator("[data-manual-copy]");
    await box.waitFor({ timeout: 15000 });
    assert((await box.innerText()).includes("自動でコピーできませんでした") && (await box.locator("textarea").inputValue()).includes("体部湿疹"), "手動コピーの小窓が出る（中身はこの患者の要約）");
    assert(t.ev.inserts.length === 1 && String(t.ev.inserts[0].output_text).includes("体部湿疹"), "要約は保存済み");
    await t.page.waitForTimeout(5000);
    assert((await t.ta.inputValue()) !== "", "「コピーしたので次へ」を押すまでは切り替わらない");
    const fb = await t.page.evaluate(() => { const b = document.querySelector("[data-sum-next]"); const f = b && b.nextElementSibling; return f ? f.textContent : ""; });
    console.log("   表示:", fb);
    assert(fb.includes("まだ切り替えていません"), "切り替えていないことが画面に出る");
    await t.page.locator("[data-copied-next]").click();
    await t.page.waitForTimeout(1500);
    assert((await t.ta.inputValue()) === "" && (await box.count()) === 0, "押すと切り替わる");
    assert(t.ev.inserts.length === 1, "切り替えで重複保存しない");
    assert(t.pageErrors.length === 0, "pageerror ゼロ" + (t.pageErrors.length ? ": " + t.pageErrors.join(" | ") : ""));
    await t.ctx.close();
  }

  console.log("6b. コピー失敗の小窓を閉じた（押さなかった）");
  {
    const t = await setup(browser, { copyFail: true });
    await t.fill("腕のかゆみが二週間続いています。夜に強くなります。前回の塗り薬は効きました。");
    await t.btn.click();
    const box = t.page.locator("[data-manual-copy]");
    await box.waitFor({ timeout: 15000 });
    await box.getByRole("button", { name: "閉じる" }).click();
    await t.page.waitForTimeout(3000);
    assert((await t.ta.inputValue()) !== "", "閉じただけでは切り替わらない");
    assert(t.pageErrors.length === 0, "pageerror ゼロ");
    await t.ctx.close();
  }

  await browser.close();
  console.log("✅ 全シナリオ PASS（Supabase・APIは全モック＝作成データなし）");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
