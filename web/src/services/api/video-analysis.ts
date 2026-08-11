import axios from "axios";
import { nanoid } from "nanoid";

import { parseVideoStoryboardResponse } from "@/lib/canvas/video-storyboard";
import { getMediaBlob } from "@/services/file-storage";
import { modelOptionName, resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData } from "@/types/canvas";

const ANALYSIS_PROMPT = `请完整分析上传的视频，并只返回一个 JSON 对象，不要输出 Markdown 或解释。

返回字段：summary、style、originalCopy、rewrittenCopy、titles、hashtags、shots。
每个 shots 项必须包含：startMs、endMs、visual、camera、action、dialogue、narration、sourceNarrationStartMs、sourceNarrationEndMs、subtitle、soundEffect、transition、generationPrompt、videoParams。每个镜头控制在 4-15 秒，优先按真实转场、动作或台词段落拆分。
必须同时分析画面和原始音轨。镜头内只要听到可辨识的人声口播，dialogue 或 narration 就不得为空，并填写相对原视频起点的 sourceNarrationStartMs、sourceNarrationEndMs；没有人声时两个字段返回 null。
所有时间码使用毫秒。generationPrompt 必须能直接用于 AI 视频生成。videoParams 可包含 size、resolution、generateAudio、watermark。`;

type AnalysisResponse = { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>; output_text?: string; output?: Array<{ content?: Array<{ text?: string }> }> };

export async function analyzeVideoStoryboard(config: AiConfig, node: CanvasNodeData, options?: { model?: string; rewriteInstruction?: string; signal?: AbortSignal; featureOrderId?: string }) {
    const selectedModel = options?.model || config.videoAnalysisModel;
    if (!selectedModel) throw new Error("请选择视频理解模型");
    const requestConfig = resolveModelRequestConfig(config, selectedModel);
    if (requestConfig.apiFormat !== "openai") throw new Error("视频反推当前仅支持 OpenAI 兼容渠道");
    const blob = await readVideoBlob(node);
    if (blob.size > 38 * 1024 * 1024) throw new Error("视频超过 38MB，完整视频反推暂不支持此大小的文件");
    const prompt = `${ANALYSIS_PROMPT}\n\n改写要求：${options?.rewriteInstruction?.trim() || "保留原意和镜头结构，整理为可编辑的中文制作脚本。"}`;
    const response = await axios.post<AnalysisResponse>(
        "/api/generations/video-analysis/proxy?path=%2Fchat%2Fcompletions",
        {
            model: modelOptionName(requestConfig.model),
            messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "video_url", video_url: { url: await blobToDataUrl(blob) } }] }],
        },
        { headers: { "Content-Type": "application/json", "X-Platform-Model": modelOptionName(requestConfig.model), "X-Platform-Protocol": requestConfig.apiFormat, "X-Idempotency-Key": nanoid(), ...(options?.featureOrderId ? { "X-Image-Feature-Order-ID": options.featureOrderId } : {}) }, signal: options?.signal },
    );
    const content = responseText(response.data);
    if (!content) throw new Error("视频理解模型没有返回可解析的内容");
    return parseVideoStoryboardResponse(content, node.metadata?.durationMs);
}

function responseText(response: AnalysisResponse) {
    if (response.output_text?.trim()) return response.output_text;
    const choice = response.choices?.[0]?.message?.content;
    if (typeof choice === "string" && choice.trim()) return choice;
    if (Array.isArray(choice)) return choice.map((item) => item.text || "").join("");
    return response.output?.flatMap((item) => item.content || []).map((item) => item.text || "").join("") || "";
}

async function readVideoBlob(node: CanvasNodeData) {
    if (node.metadata?.storageKey) {
        const stored = await getMediaBlob(node.metadata.storageKey);
        if (stored) return stored;
    }
    if (node.metadata?.content) {
        const response = await fetch(node.metadata.content);
        if (response.ok) return response.blob();
    }
    throw new Error("无法读取视频文件，请重新上传后再试");
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("视频文件读取失败"));
        reader.onload = () => resolve(String(reader.result || ""));
        reader.readAsDataURL(blob);
    });
}
