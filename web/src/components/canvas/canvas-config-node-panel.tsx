import type { CSSProperties } from "react";
import { ArrowLeftRight, Image as ImageIcon, LoaderCircle, MessageSquare, Music2, Play, Settings2, Square, Video } from "lucide-react";
import { Button, Segmented } from "antd";

import { ModelPicker } from "@/components/model-picker";
import { defaultConfig, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { CanvasTextSettingsPopover } from "./canvas-text-settings-popover";
import type { NodeGenerationInput } from "./canvas-node-generation";
import type { CanvasGenerationMode, CanvasImageWorkMode, CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

type CanvasConfigNodePanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    inputSummary: { textCount: number; imageCount: number; videoCount: number; audioCount: number };
    imageInputs: NodeGenerationInput[];
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
    onSwapImageInputs: (nodeId: string) => void;
    onGenerate: (nodeId: string) => void;
    onStop: (nodeId: string) => void;
    onComposerToggle: () => void;
};

export function CanvasConfigNodePanel({ node, isRunning, inputSummary, imageInputs, onConfigChange, onSwapImageInputs, onGenerate, onStop, onComposerToggle }: CanvasConfigNodePanelProps) {
    const globalConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = node.metadata?.generationMode || "image";
    const imageGenerationMode = node.metadata?.imageGenerationMode || "normal";
    const config = buildNodeConfig(globalConfig, node, mode);
    const chipStyle = { background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text };
    const hasAnyInput = Boolean(inputSummary.textCount || inputSummary.imageCount || inputSummary.videoCount || inputSummary.audioCount);
    const hasComposerContent = Boolean((node.metadata?.composerContent ?? node.metadata?.prompt ?? "").trim());
    const canGenerate = mode === "image" && imageGenerationMode === "competitor" ? inputSummary.imageCount >= 2 : hasComposerContent || (mode === "audio" ? inputSummary.textCount > 0 : hasAnyInput);

    return (
        <div className="thin-scrollbar flex h-full w-full cursor-move flex-col overflow-y-auto px-3 pb-3 pt-7 text-sm" style={{ color: theme.node.text }} onWheel={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3">
                <div className="shrink-0 text-sm font-semibold">生成配置</div>
                <div className="cursor-default" onMouseDown={(event) => event.stopPropagation()}>
                    <Segmented
                        size="small"
                        className="canvas-config-mode !rounded-md !p-0.5"
                        value={mode}
                        onChange={(value) => onConfigChange(node.id, { generationMode: value as CanvasGenerationMode })}
                        options={[
                            {
                                value: "image",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <ImageIcon className="size-3.5" />
                                        生图
                                    </span>
                                ),
                            },
                            {
                                value: "text",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <MessageSquare className="size-3.5" />
                                        文本
                                    </span>
                                ),
                            },
                            {
                                value: "video",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <Video className="size-3.5" />
                                        视频
                                    </span>
                                ),
                            },
                            {
                                value: "audio",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <Music2 className="size-3.5" />
                                        音频
                                    </span>
                                ),
                            },
                        ]}
                    />
                </div>
            </div>

            <div className="mb-2 flex flex-wrap gap-1.5">
                <InputChip label="提示词" value={`${inputSummary.textCount} 个`} style={chipStyle} />
                <InputChip label="参考图" value={`${inputSummary.imageCount} 张`} style={chipStyle} />
                <InputChip label="参考视频" value={`${inputSummary.videoCount} 个`} style={chipStyle} />
                <InputChip label="参考音频" value={`${inputSummary.audioCount} 个`} style={chipStyle} />
                <button type="button" className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px]" style={chipStyle} onMouseDown={(event) => event.stopPropagation()} onClick={onComposerToggle}>
                    <Settings2 className="size-3.5" />
                    组装提示词
                </button>
            </div>

            {mode === "image" ? (
                <div className="mb-2 cursor-default space-y-1.5" onMouseDown={(event) => event.stopPropagation()}>
                    <Segmented
                        block
                        size="small"
                        className="canvas-config-mode !rounded-md !p-0.5"
                        value={imageGenerationMode}
                        onChange={(value) => onConfigChange(node.id, { imageGenerationMode: value as CanvasImageWorkMode })}
                        options={[
                            { value: "normal", label: "普通生图" },
                            { value: "competitor", label: "竞品复刻" },
                        ]}
                    />
                    {imageGenerationMode === "competitor" ? <CompetitorReferenceSlots imageInputs={imageInputs} theme={theme} onSwap={() => onSwapImageInputs(node.id)} /> : null}
                </div>
            ) : null}

            <div className="mb-2 grid min-w-0 cursor-default grid-cols-[minmax(0,1fr)_148px] items-center gap-2" onMouseDown={(event) => event.stopPropagation()}>
                <ModelPicker className="canvas-compact-control h-10" config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability={mode} onMissingConfig={() => openConfigDialog(true)} fullWidth />
                {mode === "video" ? (
                    <CanvasVideoSettingsPopover config={config} placement="topRight" buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))} />
                ) : mode === "image" ? (
                    <CanvasImageSettingsPopover config={config} placement="topRight" autoAdjustOverflow={false} buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })} />
                ) : mode === "audio" ? (
                    <CanvasAudioSettingsPopover config={config} placement="topRight" buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                ) : (
                    <CanvasTextSettingsPopover config={config} placement="topRight" buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2" onConfigChange={(_, value) => onConfigChange(node.id, { reasoningEffort: value })} />
                )}
            </div>

            {mode === "video" && node.metadata?.storyboardId && (node.metadata.sourceStartMs !== undefined || node.metadata.narrationAlignmentStatus) ? <NarrationAlignmentSummary node={node} /> : null}

            <Button
                type="primary"
                className="mt-auto !h-9 !w-full !cursor-pointer !rounded-lg"
                danger={isRunning}
                disabled={!isRunning && !canGenerate}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={() => (isRunning ? onStop(node.id) : onGenerate(node.id))}
            >
                <span className="inline-flex items-center gap-1.5">
                    {isRunning ? (
                        <>
                            <LoaderCircle className="size-4 animate-spin" />
                            <Square className="size-3.5 fill-current" />
                            <span>停止</span>
                        </>
                    ) : (
                        <>
                            <Play className="size-4" />
                            <span>开始生成</span>
                        </>
                    )}
                </span>
            </Button>
        </div>
    );
}

function CompetitorReferenceSlots({ imageInputs, theme, onSwap }: { imageInputs: NodeGenerationInput[]; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onSwap: () => void }) {
    const competitor = imageInputs[0];
    const product = imageInputs[1];
    return (
        <div className="space-y-1.5 text-[11px] leading-4">
            <div className="opacity-60">按当前角色生成，可点中间图标互换。</div>
            <div className="grid grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)] items-center gap-1.5">
                <CompetitorReferenceSlot label="竞品图" input={competitor} emptyText="未连接第 1 张" theme={theme} />
                <button
                    type="button"
                    className="grid size-7 place-items-center rounded-full border opacity-70 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
                    style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.text }}
                    disabled={!competitor || !product}
                    title="互换竞品图和我的商品图"
                    onClick={onSwap}
                >
                    <ArrowLeftRight className="size-3.5" />
                </button>
                <CompetitorReferenceSlot label="我的商品图" input={product} emptyText="未连接第 2 张" theme={theme} />
            </div>
        </div>
    );
}

function CompetitorReferenceSlot({ label, input, emptyText, theme }: { label: string; input?: NodeGenerationInput; emptyText: string; theme: (typeof canvasThemes)[keyof typeof canvasThemes] }) {
    return (
        <div className="min-w-0 rounded-md border p-1.5" style={{ borderColor: theme.node.stroke }}>
            <div className="mb-1 font-medium">{label}</div>
            <div className="flex min-w-0 items-center gap-1.5">
                {input?.image?.dataUrl ? <img src={input.image.dataUrl} alt={input.title || label} className="size-7 shrink-0 rounded object-cover" style={{ border: `1px solid ${theme.node.stroke}` }} /> : <div className="size-7 shrink-0 rounded border border-dashed opacity-40" style={{ borderColor: theme.node.stroke }} />}
                <div className="min-w-0 truncate opacity-70">{input?.title || emptyText}</div>
            </div>
        </div>
    );
}

function NarrationAlignmentSummary({ node }: { node: CanvasNodeData }) {
    const metadata = node.metadata;
    const sourceRange = formatRange(metadata?.sourceStartMs, metadata?.sourceEndMs);
    const sourceNarration = formatRange(metadata?.sourceNarrationStartMs, metadata?.sourceNarrationEndMs);
    const sourceTimingLabel = sourceNarration === "--" ? "未识别" : metadata?.sourceNarrationTimingSource === "deepgram" ? "Deepgram 校准" : "模型估算";
    const narrationRange = formatRange(metadata?.narrationStartMs, metadata?.narrationEndMs);
    const clipMs = metadata?.narrationStartMs !== undefined && metadata.narrationEndMs !== undefined ? metadata.narrationEndMs - metadata.narrationStartMs : metadata?.sourceStartMs !== undefined && metadata.sourceEndMs !== undefined ? metadata.sourceEndMs - metadata.sourceStartMs : undefined;
    const status = metadata?.narrationAlignmentStatus === "matched" ? "已匹配" : metadata?.narrationAlignmentStatus === "failed" ? `匹配失败${metadata.narrationAlignmentError ? `：${metadata.narrationAlignmentError}` : ""}` : "等待生成旁白";
    return (
        <div className="mb-2 space-y-1 border-y py-2 text-[11px] leading-4 opacity-65">
            <div>原片 {sourceRange} · 口播 {sourceNarration}（{sourceTimingLabel}）</div>
            <div>新旁白 {narrationRange} · 剪辑 {clipMs === undefined ? "--" : `${(clipMs / 1000).toFixed(2)}s`} · 生成 {metadata?.seconds || "--"}s</div>
            <div>{status}</div>
        </div>
    );
}

function formatRange(startMs: number | undefined, endMs: number | undefined) {
    return startMs === undefined || endMs === undefined ? "--" : `${formatTimestamp(startMs)}-${formatTimestamp(endMs)}`;
}

function formatTimestamp(value: number) {
    const total = Math.max(0, Math.round(value));
    const minutes = Math.floor(total / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    const millis = total % 1000;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function InputChip({ label, value, style }: { label: string; value: string; style: CSSProperties }) {
    return (
        <div className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px]" style={style}>
            <span>{label}</span>
            <span className="font-medium">{value}</span>
        </div>
    );
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasGenerationMode): AiConfig {
    return {
        ...globalConfig,
        model: resolveModelForCapability(globalConfig, node.metadata?.model, mode),
        reasoningEffort: node.metadata?.reasoningEffort || globalConfig.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: node.metadata?.size || globalConfig.size || defaultConfig.size,
        background: node.metadata?.background ?? globalConfig.background ?? defaultConfig.background,
        videoSeconds: node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    return { audioInstructions: value };
}
