import { nanoid } from "nanoid";

import { ApiError } from "./client";

export type TranscriptionWord = { text: string; startMs: number; endMs: number; confidence?: number };
export type TranscriptionResult = { text: string; words: TranscriptionWord[] };

export async function transcribeMedia(input: { name: string; blob?: Blob | null; sourceUrl?: string; signal?: AbortSignal; featureOrderId?: string }) {
    const body = new FormData();
    if (input.blob) body.set("media", input.blob, input.name);
    else if (input.sourceUrl) body.set("sourceUrl", input.sourceUrl);
    else throw new Error("无法读取需要转写的视频或音频");
    const response = await fetch("/api/media/transcriptions", {
        method: "POST",
        headers: { "X-Idempotency-Key": nanoid(), ...(input.featureOrderId ? { "X-Image-Feature-Order-ID": input.featureOrderId } : {}) },
        credentials: "same-origin",
        body,
        signal: input.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: string; message?: string; transcription?: TranscriptionResult } | null;
    if (!response.ok) throw new ApiError(payload?.code || "TRANSCRIPTION_FAILED", response.status, payload?.message || "原片语音识别失败");
    if (!payload?.transcription) throw new Error("平台没有返回转写结果");
    return payload.transcription;
}
