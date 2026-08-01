import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";
import workerURL from "@ffmpeg/ffmpeg/worker?url";

export type BrowserVideoComposeClip = { name: string; blob: Blob };
export type BrowserNarrationCompose = { name: string; blob: Blob; clipDurationsMs: number[] };
export type BrowserVideoComposeOptions = {
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
    onPhase?: (phase: BrowserVideoComposePhase) => void;
    narration?: BrowserNarrationCompose;
};

export type BrowserVideoComposePhase = "加载处理引擎" | "读取素材" | "分析旁白" | "转码片段" | "合并成片" | "保存结果";

export const BROWSER_COMPOSE_WARNING_BYTES = 300 * 1024 * 1024;

export function estimateBrowserComposeMemoryBytes(totalBytes: number) {
    return Math.max(0, Math.round(totalBytes * 3));
}

let ffmpeg: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let running = false;

export function sortVideoComposeNodes<T extends { position: { x: number; y: number }; metadata?: { storyboardShotIndex?: number } }>(nodes: T[]) {
    const hasStoryboardOrder = nodes.length > 0 && nodes.every((node) => Number.isInteger(node.metadata?.storyboardShotIndex));
    return [...nodes].sort((a, b) => hasStoryboardOrder ? (a.metadata!.storyboardShotIndex! - b.metadata!.storyboardShotIndex!) : a.position.y - b.position.y || a.position.x - b.position.x);
}

export function isVideoComposeRunActive(signal: AbortSignal, startedProjectId: string, activeProjectId: string) {
    return !signal.aborted && startedProjectId === activeProjectId;
}

export async function fetchBrowserMedia(sourceUrl: string, signal?: AbortSignal) {
    try {
        const response = await fetch(sourceUrl, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.blob();
    } catch (error) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        throw new Error(`浏览器无法读取该视频地址，可能被来源网站的跨域策略阻止：${error instanceof Error ? error.message : String(error)}`);
    }
}

export async function analyzeNarrationTimeline(audio: BrowserVideoComposeClip, options: { signal?: AbortSignal } = {}) {
    const engine = await loadFFmpeg(options.signal);
    const input = `narration-analysis-${Date.now()}.bin`;
    const durationOutput = `${input}.duration.txt`;
    try {
        await engine.writeFile(input, await fetchFile(audio.blob), { signal: options.signal });
        await assertExitCode(await engine.ffprobe(["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", input, "-o", durationOutput], -1, { signal: options.signal }), "无法读取旁白音频时长");
        const durationText = await engine.readFile(durationOutput, "utf8", { signal: options.signal });
        const durationMs = Math.round(Number(String(durationText).trim()) * 1000);
        if (!durationMs) throw new Error("无法读取旁白音频时长");
        const logs: string[] = [];
        const onLog = ({ message }: { message: string }) => logs.push(message);
        engine.on("log", onLog);
        try {
            await assertExitCode(await engine.exec(["-hide_banner", "-i", input, "-af", "silencedetect=noise=-35dB:d=0.12", "-f", "null", "-"], -1, { signal: options.signal }), "旁白停顿分析失败");
        } finally {
            engine.off("log", onLog);
        }
        return { durationMs, silences: parseSilences(logs.join("\n")) };
    } catch (error) {
        if (options.signal?.aborted) {
            resetFFmpeg(engine);
            throw new DOMException("Aborted", "AbortError");
        }
        resetFFmpeg(engine);
        throw error;
    } finally {
        await removeFiles(engine, [input, durationOutput]);
    }
}

export async function composeVideosInBrowser(clips: BrowserVideoComposeClip[], options: BrowserVideoComposeOptions = {}) {
    if (running) throw new Error("已有视频正在合并，请等待当前任务完成");
    if (clips.length < 2) throw new Error("至少选择两个视频");
    if (options.narration && options.narration.clipDurationsMs.length !== clips.length) throw new Error(`旁白时间轴包含 ${options.narration.clipDurationsMs.length} 段，但选择了 ${clips.length} 个视频`);

    running = true;
    let engine: FFmpeg | null = null;
    const files: string[] = [];
    const normalized: string[] = [];
    const output = `result-${Date.now()}.mp4`;
    try {
        options.onPhase?.("加载处理引擎");
        engine = await loadFFmpeg(options.signal);
        options.onPhase?.("读取素材");
        options.onProgress?.(3);
        for (let index = 0; index < clips.length; index += 1) {
            const input = `input-${String(index + 1).padStart(3, "0")}.bin`;
            files.push(input);
            await engine.writeFile(input, await fetchFile(clips[index].blob), { signal: options.signal });
            options.onProgress?.(Math.round(3 + ((index + 1) / clips.length) * 9));
        }
        let narrationInput = "";
        if (options.narration) {
            narrationInput = "narration.bin";
            files.push(narrationInput);
            await engine.writeFile(narrationInput, await fetchFile(options.narration.blob), { signal: options.signal });
        }

        for (let index = 0; index < clips.length; index += 1) {
            const input = files[index];
            const clipOutput = `clip-${String(index + 1).padStart(3, "0")}.mp4`;
            normalized.push(clipOutput);
            files.push(clipOutput);
            const start = 12 + (index / clips.length) * 68;
            const end = 12 + ((index + 1) / clips.length) * 68;
            const args = options.narration
                ? timelineNormalizeArgs(input, clipOutput, options.narration.clipDurationsMs[index])
                : normalizeArgs(input, clipOutput, await hasAudio(engine, input, options.signal));
            options.onPhase?.("转码片段");
            await run(engine, args, start, end, options);
        }

        options.onPhase?.("合并成片");
        const listFile = "concat.txt";
        files.push(listFile);
        await engine.writeFile(listFile, normalized.map((file) => `file '${file}'`).join("\n") + "\n", { signal: options.signal });
        const joined = options.narration ? "joined.mp4" : output;
        files.push(joined);
        await run(engine, ["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", joined], 80, options.narration ? 90 : 98, options);
        if (options.narration) {
            files.push(output);
            const durationMs = options.narration.clipDurationsMs.reduce((sum, value) => sum + value, 0);
            await run(engine, narrationMuxArgs(joined, narrationInput, output, durationMs), 90, 99, options);
        }
        options.onPhase?.("保存结果");
        const data = await engine.readFile(output, undefined, { signal: options.signal });
        if (typeof data === "string") throw new Error("浏览器视频合成结果格式无效");
        options.onProgress?.(100);
        return new Blob([new Uint8Array(data)], { type: "video/mp4" });
    } catch (error) {
        if (options.signal?.aborted) {
            resetFFmpeg(engine);
            throw new DOMException("Aborted", "AbortError");
        }
        resetFFmpeg(engine);
        throw error;
    } finally {
        running = false;
        if (engine && !options.signal?.aborted) await removeFiles(engine, Array.from(new Set(files)));
    }
}

async function loadFFmpeg(signal?: AbortSignal) {
    if (ffmpeg?.loaded) return ffmpeg;
    if (!loadPromise) {
        const instance = new FFmpeg();
        const base = new URL(import.meta.env.BASE_URL || "/", window.location.origin);
        loadPromise = instance.load({
            classWorkerURL: workerURL,
            coreURL: new URL("ffmpeg/ffmpeg-core.js", base).href,
            wasmURL: new URL("ffmpeg/ffmpeg-core.wasm", base).href,
        }, { signal }).then(() => {
            ffmpeg = instance;
            return instance;
        }).catch((error) => {
            instance.terminate();
            loadPromise = null;
            throw error;
        });
    }
    return await loadPromise;
}

async function hasAudio(engine: FFmpeg, input: string, signal?: AbortSignal) {
    const output = `${input}.audio.txt`;
    try {
        await engine.ffprobe(["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", input, "-o", output], -1, { signal });
        return Boolean(String(await engine.readFile(output, "utf8", { signal })).trim());
    } finally {
        await removeFiles(engine, [output]);
    }
}

async function run(engine: FFmpeg, args: string[], start: number, end: number, options: BrowserVideoComposeOptions) {
    const onProgress = ({ progress }: { progress: number }) => options.onProgress?.(Math.round(start + Math.max(0, Math.min(1, progress)) * (end - start)));
    const logs: string[] = [];
    const onLog = ({ message }: { message: string }) => {
        logs.push(message);
        if (logs.length > 20) logs.shift();
    };
    engine.on("progress", onProgress);
    engine.on("log", onLog);
    try {
        const code = await engine.exec(args, -1, { signal: options.signal });
        const detail = [...logs].reverse().find((line) => line.trim() && !line.startsWith("frame="));
        if (code !== 0) throw new Error(`浏览器 FFmpeg 处理失败（退出码 ${code}${detail ? `：${detail.trim()}` : ""}）`);
    } finally {
        engine.off("progress", onProgress);
        engine.off("log", onLog);
    }
}

function normalizeArgs(input: string, output: string, audio: boolean) {
    const filter = "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,fps=30";
    return ["-i", input, ...(!audio ? ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"] : []), "-map", "0:v:0", "-map", audio ? "0:a:0" : "1:a:0", "-vf", filter, "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "8M", "-maxrate", "8M", "-bufsize", "16M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", ...(!audio ? ["-shortest"] : []), "-movflags", "+faststart", output];
}

function timelineNormalizeArgs(input: string, output: string, durationMs: number) {
    const duration = seconds(durationMs);
    const filter = `scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,fps=30,tpad=stop_mode=clone:stop_duration=${duration},trim=duration=${duration},setpts=PTS-STARTPTS`;
    return ["-i", input, "-map", "0:v:0", "-vf", filter, "-an", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "8M", "-maxrate", "8M", "-bufsize", "16M", "-pix_fmt", "yuv420p", "-movflags", "+faststart", output];
}

function narrationMuxArgs(video: string, narration: string, output: string, durationMs: number) {
    const duration = seconds(durationMs);
    return ["-i", video, "-i", narration, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-af", `apad,atrim=duration=${duration}`, "-t", duration, "-movflags", "+faststart", output];
}

function parseSilences(output: string) {
    const silences: Array<{ startMs: number; endMs: number }> = [];
    let startMs: number | null = null;
    output.split(/\r?\n/).forEach((line) => {
        const start = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
        if (start) startMs = Math.max(0, Math.round(Number(start[1]) * 1000));
        const end = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)/);
        if (end && startMs !== null) {
            silences.push({ startMs, endMs: Math.max(startMs, Math.round(Number(end[1]) * 1000)) });
            startMs = null;
        }
    });
    return silences;
}

async function removeFiles(engine: FFmpeg, files: string[]) {
    await Promise.all(files.map((file) => engine.deleteFile(file).catch(() => false)));
}

function assertExitCode(code: number, message: string) {
    if (code !== 0) throw new Error(`${message}（退出码 ${code}）`);
}

function seconds(durationMs: number) {
    return String(Math.max(0.001, Math.round(durationMs) / 1000));
}

function resetFFmpeg(engine: FFmpeg | null) {
    engine?.terminate();
    if (!engine || ffmpeg === engine) ffmpeg = null;
    loadPromise = null;
}
