// 検証シナリオ: 無音から Whisper が作る動画の決まり文句を、表記ゆれの系統で落とす（2026-12-19 record-contamination-fix §3）
// 実行: node scripts/verify-scenario-video-phrase-variants.cjs <BASE_URL> <音声wav>
//   /api/transcribe はモックで、12/11 10:08 に素通りした文と、系統の別の語（映像・動画・video）を順に返す
//   （モックなのでサーバー側のフィルターは通らない＝画面側の filterTranscriptNoise だけで落ちるかを見る。Avalon・Gemini と同じ経路）
//   診察の言い回し（「この動画を見てください」「LINE登録してください」）は残る。Supabase・その他APIも全モック（作成データなし）
let pw;
try { pw = require("playwright"); }
catch { pw = require("/Users/tpjatpja/.npm/_npx/e41f203b7505f1fb/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:3100";
const WAV = process.argv[3];
function assert(cond, msg) { if (!cond) throw new Error("ASSERT FAILED: " + msg); console.log("  ✓ " + msg); }
const TEXTS = [
  "んん うっ\n次のビデオでお会いしましょう。\n私のビデオを見てくれてありがとう。",
  "次の動画でまたお会いしましょう。最後まで見てくれてありがとうございました。",
  "Thank you so much for watching. この動画を見てください。",
  "高評価と購読をよろしくお願いします。LINE登録してください。",
];
(async () => {
  if (!WAV) throw new Error("音声wavのパスを第2引数に指定してください");
  const browser = await pw.chromium.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + WAV] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, permissions: ["microphone"] });
  await ctx.route(/\/rest\/v1\//, (r) => { const m = r.request().method(); return m === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: "[]" }) : m === "HEAD" ? r.fulfill({ status: 200, headers: { "content-range": "*/0" }, body: "" }) : r.fulfill({ status: 201, contentType: "application/json", body: '{"id":"verify-x"}' }); });
  await ctx.route(/\/storage\/v1\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await ctx.route("**/api/log-usage", (r) => r.fulfill({ status: 200, body: "{}" }));
  let nT = 0;
  await ctx.route("**/api/transcribe", (r) => { const t = TEXTS[nT++] || ""; r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ text: t }) }); });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  const ta = page.locator('textarea[placeholder*="録音ボタン"]').first();
  await ta.waitFor({ timeout: 30000 });
  const rec = page.locator('button[title="録音開始 / 停止"]').first();
  for (let i = 0; i < 10; i++) { await rec.click(); await page.waitForTimeout(1500); if (await page.getByText(/録音中/).count()) break; }
  for (let i = 0; i < 600 && nT < TEXTS.length; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(2500);
  await rec.click();
  await page.waitForTimeout(2000);
  const v = await ta.inputValue();
  console.log("   書き起こし欄:", JSON.stringify(v));
  for (const bad of ["ビデオでお会い", "ビデオを見てくれて", "動画でまたお会い", "最後まで見てくれて", "for watching", "購読"]) assert(!v.includes(bad), `消える: 「${bad}」`);
  for (const good of ["この動画を見てください", "LINE登録してください"]) assert(v.includes(good), `残る（診察の言い回し）: 「${good}」`);
  assert(pageErrors.length === 0, "pageerror ゼロ" + (pageErrors.length ? ": " + pageErrors.join(" | ") : ""));
  await browser.close();
  console.log("✅ PASS（Supabase・APIは全モック＝作成データなし）");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message || e); process.exit(1); });
