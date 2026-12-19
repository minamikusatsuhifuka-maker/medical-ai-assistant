import { logUsage } from "../../lib/log-usage";
import { callGeminiWithFallback, extractGeminiText, geminiOutputTokens } from "../../lib/gemini-models";
import { filterDangerousNoiseCandidates, NOISE_PROMPT_GUARD } from "../../lib/dangerous-correction";

export const maxDuration = 30;

export async function POST(request) {
  try {
    const { text, registered } = await request.json();
    if (!text || !text.trim()) {
      return Response.json({ candidates: [] });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const registeredList = (registered || []).join("、");

    const prompt = `以下は皮膚科クリニックの音声書き起こしテキストです。
診察・医療・クリニック運営と無関係なノイズテキストを検出してください。

【ノイズの定義】
- テレビ・動画・YouTube由来のフレーズ（「次の映像でお会いしましょう」など）
- 周囲の無関係な会話（診察と関係ない日常会話）
- 音声認識の誤認識による意味不明なフレーズ
- SNS・ネット由来のフレーズ
- 繰り返しパターン（同じ文が2回以上）

【除外するもの（ノイズではない）】
- 患者の訴え・症状の説明
- 医師の診断・処方・指示
- 薬品名・疾患名・施術名
- クリニック運営・経営に関する会話
- スタッフ間の業務会話

${registeredList ? `【既に登録済みのパターン（除外）】\n${registeredList}\n` : ""}
${NOISE_PROMPT_GUARD}

JSON形式のみで返してください：
{"candidates":[{"text":"ノイズテキスト","reason":"理由"}]}

書き起こしテキスト：
${text.substring(0, 5000)}`;

    const requestBody = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      // 2026-12-19（gemini-helium §2）: 3000 → 5000。Helium(low) の実測で思考 1521＋本文 252＝上限の 59% を使った回があった（思考は回ごとにばらつく）
      generationConfig: { temperature: 0.2, maxOutputTokens: 5000 },
    });

    let data, usedModel;
    try {
      ({ data, model: usedModel } = await callGeminiWithFallback(apiKey, requestBody, "scan-noise"));
    } catch (apiErr) {
      // 旧実装はここで {candidates:[]} を返し失敗を「0件」に偽装していた。成功偽装をやめ500で返す。
      // 実ステータス(404等)はlib側のconsole.errorに残す（機密のためレスポンスへは透過しない）。
      console.error("[scan-noise] Gemini all-models failed:", apiErr.message);
      return Response.json({ candidates: [], error: "ノイズAI呼び出しに失敗しました" }, { status: 500 });
    }

    try { await logUsage({ route: "/api/scan-noise", model: usedModel, context: "noise-scan", input_tokens: data.usageMetadata?.promptTokenCount || 0, output_tokens: geminiOutputTokens(data.usageMetadata), cached_tokens: data.usageMetadata?.cachedContentTokenCount || 0, request_meta: { char_length: text?.length || 0 } }); } catch(e) { console.error("[logUsage] scan-noise:", e); }
    let content = extractGeminiText(data);
    content = content.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();

    let parsed = { candidates: [] };
    try { parsed = JSON.parse(content); } catch {
      const m = content.match(/\{[\s\S]*"candidates"[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
    }

    // 登録済みを除外
    const registeredSet = new Set(registered || []);
    const filtered = (parsed.candidates || []).filter(c => !registeredSet.has(c.text));

    // 汚染型（医療内容含有・短すぎ・日常語）の削除候補を提案段階で除外
    return Response.json({ candidates: filterDangerousNoiseCandidates(filtered) });
  } catch (e) {
    console.error("scan-noise error:", e);
    return Response.json({ candidates: [], error: e.message }, { status: 500 });
  }
}
