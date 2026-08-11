import { ArrowLeft, ArrowRight, BookOpen, CheckSquare, ClipboardPaste, Download, FolderPlus, History, ImagePlus, LoaderCircle, PenLine, Plus, SlidersHorizontal, Sparkles, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Drawer, Empty, Image, Input, Modal, Tag, Tooltip, Typography } from "antd";
import localforage from "localforage";
import { saveAs } from "file-saver";

import { ImageSettingsPanel } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { PromptSelectDialog } from "@/components/prompts/prompt-select-dialog";
import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { canvasThemes } from "@/lib/canvas-theme";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { modelOptionLabel, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { nanoid } from "nanoid";
import { formatBytes, formatDuration, getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { requestEdit, requestGeneration, requestImageQuestion, type AiTextMessage } from "@/services/api/image";
import { getAdminSystemPromptTemplates, getSystemPromptContent } from "@/services/api/system-prompts";
import { deleteStoredImages, imageToDataUrl, resolveImageUrl, uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useWorkbenchAgentStore } from "@/stores/use-workbench-agent-store";
import { useUserStore } from "@/stores/use-user-store";
import { completeImageFeatureOrder, getGenerationOrder, getGenerationReady, startImageFeatureOrder, type ImageFeatureCode } from "@/services/api/billing";
import type { ReferenceImage } from "@/types/image";

type GeneratedImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    durationMs: number;
    width: number;
    height: number;
    bytes: number;
    mimeType?: string;
};

type GenerationResult = {
    id: string;
    status: "pending" | "success" | "failed" | "recovering";
    image?: GeneratedImage;
    error?: string;
};

type GenerationLog = {
    id: string;
    createdAt: number;
    title: string;
    prompt: string;
    time: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    durationMs: number;
    successCount: number;
    failCount: number;
    imageCount: number;
    size: string;
    quality: string;
    status: "成功" | "失败" | "待恢复";
    referenceMode?: ReferenceMode;
    competitorReferences?: ReferenceImage[];
    productReferences?: ReferenceImage[];
    images: GeneratedImage[];
    thumbnails: string[];
};

type GenerationLogConfig = Pick<AiConfig, "model" | "imageModel" | "quality" | "size" | "count">;

type UpdateAiConfig = <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
type ReferenceMode = "normal" | "competitor" | "detail";
type ReferenceTarget = "normal" | "competitor" | "product";
type DetailPromptConfig = { planner: string; generation: string };
type GenerationStage = "planning" | "generating" | null;
type DetailColumnCount = 3 | 4 | 5;
type DetailPlanModule = { id?: string; type?: string; title?: string; subtitle?: string; height?: number; sourceImageIndexes?: number[]; visualPrompt?: string };
type DetailPlan = { modules: DetailPlanModule[] };

const LOG_STORE_KEY = "infinite-canvas:image_generation_logs";
const RESULT_ACTION_BUTTON_CLASS = "min-w-0 px-1.5 [&_.ant-btn-icon]:shrink-0 [&>span:last-child]:min-w-0 [&>span:last-child]:truncate";
const logStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
async function createDetailPlan(config: AiConfig, model: string, requirement: string, references: ReferenceImage[], featureOrderId: string, plannerPrompt: string, columns: DetailColumnCount) {
    const images = await Promise.all(references.map(async (reference) => imageToDataUrl(reference)));
    const referenceContent = images.flatMap((url, index) => [
        { type: "text" as const, text: `参考图${index + 1}（只能使用这张图中实际可见的角度和细节）：` },
        { type: "image_url" as const, image_url: { url } },
    ]);
    const messages: AiTextMessage[] = [
        {
            role: "system",
            content: `${plannerPrompt}\n\n【系统输出要求】你必须只返回一个有效 JSON 对象，不要输出解释、标题或 Markdown 代码块。格式：{"modules":[{"id":"m1","type":"hero","title":"","subtitle":"","height":900,"sourceImageIndexes":[1],"visualPrompt":""}]}。modules 必须为 10-18 个，并按最终阅读顺序排列；height 只能是 600、750、900、1000、1125、1280；sourceImageIndexes 只能引用实际传入且可见的参考图；visualPrompt 必须说明本模块如何承接上一模块并引出下一模块。`,
        },
        {
            role: "user",
            content: [{ type: "text", text: `总览布局：严格使用 ${columns} 列等宽网格。\n用户需求：${requirement || "用户未补充文字要求，请完全根据商品参考图自动完成策划。"}` }, ...referenceContent],
        },
    ];
    return requestImageQuestion({ ...config, model }, messages, () => {}, { featureOrderId });
}

function buildDetailImagePrompt(template: string, requirement: string, plan: string, columns: DetailColumnCount) {
    return `${template}\n\n本次总览必须严格使用 ${columns} 列等宽网格。\n\n用户需求：${requirement || "用户未补充文字要求，请完全根据商品参考图与视觉策划生成。"}\n\n详情页视觉策划：${plan}`;
}

function parseDetailPromptConfig(content: string): DetailPromptConfig {
    try {
        const value = JSON.parse(content) as Partial<DetailPromptConfig>;
        return { planner: value.planner?.trim() || "", generation: value.generation?.trim() || "" };
    } catch {
        return { planner: "", generation: "" };
    }
}

function parseDetailPlan(content: string): DetailPlan {
    const normalized = content.replace(/```json|```/gi, "").trim();
    const start = normalized.indexOf("{");
    const end = normalized.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("文本策划未返回结构化详情模块方案");
    let parsed: Partial<DetailPlan>;
    try {
        parsed = JSON.parse(normalized.slice(start, end + 1)) as Partial<DetailPlan>;
    } catch {
        throw new Error("文本策划结果不是有效的详情模块方案");
    }
    const modules = Array.isArray(parsed.modules) ? parsed.modules.filter((item): item is DetailPlanModule => Boolean(item && typeof item === "object")) : [];
    if (modules.length < 10 || modules.length > 18) throw new Error(`详情模块数量无效：应为10–18张，当前为${modules.length}张`);
    return { modules: modules.map((item, index) => ({ ...item, id: item.id || `detail-${index + 1}`, height: normalizeDetailHeight(item.height) })) };
}

function normalizeDetailHeight(value: number | undefined) {
    const options = [600, 750, 900, 1000, 1125, 1280];
    const target = Math.max(600, Math.min(1280, Number(value) || 900));
    return options.reduce((best, item) => Math.abs(item - target) < Math.abs(best - target) ? item : best, options[0]);
}

async function generateDetailMaster(config: AiConfig, model: string, plan: DetailPlan, references: ReferenceImage[], featureOrderId: string, generationPrompt: string, columns: DetailColumnCount, onProgress: (completed: number, total: number) => void) {
    const runModule = async (module: DetailPlanModule, index: number, finalFeatureOrder = false) => {
        const sourceIndexes = (module.sourceImageIndexes || []).map((value) => Number(value) - 1).filter((value) => value >= 0 && value < references.length);
        const sourceReferences = (sourceIndexes.length ? sourceIndexes : [0]).map((value) => references[value]).filter(Boolean);
        if (!sourceReferences.length) throw new Error(`模块${index + 1}缺少可用参考图`);
        const height = normalizeDetailHeight(module.height);
        const requestHeight = Math.max(656, Math.ceil((height / 750 * 1024) / 16) * 16);
        const modulePrompt = `${generationPrompt}\n\n本次只生成一个独立详情模块，不要生成总览拼版。\n模块编号：${index + 1}\n模块类型：${module.type || "电商详情模块"}\n模块标题：${module.title || ""}\n模块说明：${module.subtitle || ""}\n模块视觉要求：${module.visualPrompt || "以参考图中可见的商品角度和细节完成高级电商构图。"}\n成品逻辑尺寸：750×${height}，当前草稿请求尺寸：1024×${requestHeight}。\n严格禁止生成参考图中没有展示的背面、底部、内部结构、材质断面、测试数据、认证、功效或其他商品细节；只能使用传入参考图中实际可见的内容。`;
        const result = await requestEdit({ ...config, model, count: "1", size: `1024x${requestHeight}`, quality: "medium", background: "" }, modulePrompt, sourceReferences, undefined, { featureOrderId, finalFeatureOrder });
        const image = result[0];
        if (!image) throw new Error(`模块${index + 1}未返回图片`);
        const meta = await readImageMeta(image.dataUrl);
        onProgress(index + 1, plan.modules.length);
        return { id: image.id, dataUrl: image.dataUrl, durationMs: 0, width: meta.width, height: meta.height, bytes: getDataUrlByteSize(image.dataUrl) } satisfies GeneratedImage;
    };
    const draftModules = plan.modules.slice(0, -1);
    const completedModules: GeneratedImage[] = [];
    for (let start = 0; start < draftModules.length; start += 3) {
        const batch = await Promise.all(draftModules.slice(start, start + 3).map((module, offset) => runModule(module, start + offset)));
        completedModules.push(...batch);
    }
    completedModules.push(await runModule(plan.modules[plan.modules.length - 1], plan.modules.length - 1, true));
    return composeDetailMaster(completedModules, plan.modules, columns);
}

async function composeDetailMaster(images: GeneratedImage[], modules: DetailPlanModule[], columns: DetailColumnCount) {
    const masterWidth = 1024;
    const gap = 8;
    const columnWidth = Math.floor((masterWidth - gap * (columns - 1)) / columns);
    const bins = Array.from({ length: columns }, () => ({ height: 0, items: [] as Array<{ image: GeneratedImage; module: DetailPlanModule; y: number }> }));
    modules.map((module, index) => ({ module, image: images[index], height: normalizeDetailHeight(module.height) })).sort((a, b) => b.height - a.height).forEach(({ image, module, height }) => {
        const bin = bins.reduce((best, current) => current.height < best.height ? current : best, bins[0]);
        const y = bin.height;
        bin.items.push({ image, module, y });
        bin.height += Math.round((height / 750) * columnWidth) + gap;
    });
    const masterHeight = Math.max(...bins.map((bin) => bin.height), 1) - gap;
    const canvas = document.createElement("canvas");
    canvas.width = masterWidth;
    canvas.height = masterHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建详情图总览画布");
    context.fillStyle = "#f3efe8";
    context.fillRect(0, 0, masterWidth, masterHeight);
    await Promise.all(bins.flatMap((bin, column) => bin.items.map(async ({ image, module, y }) => {
        const source = new window.Image();
        await new Promise<void>((resolve, reject) => { source.onload = () => resolve(); source.onerror = () => reject(new Error("无法读取详情模块图片")); source.src = image.dataUrl; });
        const height = Math.round((normalizeDetailHeight(module.height) / 750) * columnWidth);
        drawImageCover(context, source, column * (columnWidth + gap), y, columnWidth, height);
    })));
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    const meta = await readImageMeta(dataUrl);
    return { id: nanoid(), dataUrl, durationMs: images.reduce((total, image) => total + image.durationMs, 0), width: meta.width, height: meta.height, bytes: getDataUrlByteSize(dataUrl) } satisfies GeneratedImage;
}

function drawImageCover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    context.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
}

export default function ImagePage() {
    const { message } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragDepthRef = useRef(0);
    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const isAdmin = useUserStore((state) => state.user?.role === "admin");
    const [prompt, setPrompt] = useState("");
    const [references, setReferences] = useState<ReferenceImage[]>([]);
    const [referenceMode, setReferenceMode] = useState<ReferenceMode>("normal");
    const [competitorReferences, setCompetitorReferences] = useState<ReferenceImage[]>([]);
    const [productReferences, setProductReferences] = useState<ReferenceImage[]>([]);
    const [results, setResults] = useState<GenerationResult[]>([]);
    const [logs, setLogs] = useState<GenerationLog[]>([]);
    const [running, setRunning] = useState(false);
    const [generationStage, setGenerationStage] = useState<GenerationStage>(null);
    const [detailColumns, setDetailColumns] = useState<DetailColumnCount>(4);
    const [logsOpen, setLogsOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [startedAt, setStartedAt] = useState(0);
    const [elapsedMs, setElapsedMs] = useState(0);
    const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
    const [previewLog, setPreviewLog] = useState<GenerationLog | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [isReferenceDragActive, setIsReferenceDragActive] = useState(false);
    const [dragReferenceTarget, setDragReferenceTarget] = useState<ReferenceTarget>("normal");
    const [uploadTarget, setUploadTarget] = useState<ReferenceTarget>("normal");
    const [autoRunToken, setAutoRunToken] = useState(0);
    const imageCommand = useWorkbenchAgentStore((state) => state.imageCommand);
    const clearImageCommand = useWorkbenchAgentStore((state) => state.clearImageCommand);
    const updateAgentTask = useWorkbenchAgentStore((state) => state.updateTask);
    const processedCommandRef = useRef(0);
    const agentTaskIdRef = useRef<string | undefined>(undefined);
    const generationStartRef = useRef(false);

    const model = effectiveConfig.imageModel || effectiveConfig.model;
    const detailPlannerModel = resolveModelForCapability(effectiveConfig, undefined, "text");
    const canGenerate = referenceMode === "competitor" ? competitorReferences.length > 0 && productReferences.length > 0 : referenceMode === "detail" ? references.length > 0 : Boolean(prompt.trim());
    const generationStageLabel = generationStage === "planning" ? "正在理解商品" : "正在生成图片";
    const generateButtonLabel =
        running
            ? generationStageLabel
            : canGenerate
              ? "开始生成"
              : referenceMode === "competitor"
                ? "请上传竞品图和商品图"
                : referenceMode === "detail"
                  ? !references.length
                    ? "请上传商品参考图"
                    : "开始生成"
                  : "请填写提示词";
    const generationCount = referenceMode === "detail" ? 1 : Math.max(1, Math.min(10, Number(config.count) || 1));
    const requestReferences = () => (referenceMode === "competitor" ? [...competitorReferences, ...productReferences] : references);
    const featureCode: ImageFeatureCode = referenceMode === "detail" ? "image.detail" : referenceMode === "competitor" ? "image.competitor" : "image.normal";

    const warnAdminIfCompetitorPromptMissing = async () => {
        if (!isAdmin || referenceMode !== "competitor") return;
        try {
            const item = (await getAdminSystemPromptTemplates()).items.find((value) => value.key === "image.competitor_remix");
            if (!item?.enabled || !item.content.trim()) {
                message.warning("竞品复刻内置提示词未启用或内容为空，请到管理系统 > 内置提示词管理配置。");
            }
        } catch {
            // 普通生成不因为管理端提示词检查失败而中断。
        }
    };

    useEffect(() => {
        if (!running || !startedAt) return;
        const timer = window.setInterval(() => setElapsedMs(performance.now() - startedAt), 1000);
        return () => window.clearInterval(timer);
    }, [running, startedAt]);

    useEffect(() => {
        void refreshLogs();
    }, []);

    const appendReferences = (target: ReferenceTarget, nextReferences: ReferenceImage[]) => {
        if (target === "competitor") setCompetitorReferences((value) => [...value, ...nextReferences]);
        else if (target === "product") setProductReferences((value) => [...value, ...nextReferences]);
        else setReferences((value) => [...value, ...nextReferences]);
    };

    const addReferences = async (files?: FileList | null, target: ReferenceTarget = referenceMode === "competitor" ? "product" : "normal") => {
        const imageFiles = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
        const nextReferences = await Promise.all(
            imageFiles.map(async (file) => {
                const image = await uploadImage(file);
                return { id: nanoid(), name: file.name, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey };
            }),
        );
        appendReferences(target, nextReferences);
    };

    const addReferencesFromClipboard = async (target: ReferenceTarget = referenceMode === "competitor" ? "product" : "normal") => {
        try {
            const items = await navigator.clipboard.read();
            const blobs = await Promise.all(items.flatMap((item) => item.types.filter((type) => type.startsWith("image/")).map((type) => item.getType(type))));
            if (!blobs.length) {
                message.error("剪切板里没有可读取的图片");
                return;
            }
            const nextReferences = await Promise.all(
                blobs.map(async (blob, index) => {
                    const image = await uploadImage(blob);
                    return { id: nanoid(), name: `clipboard-${index + 1}.png`, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey };
                }),
            );
            appendReferences(target, nextReferences);
            message.success(`已读取 ${nextReferences.length} 张参考图`);
        } catch {
            message.error("剪切板里没有可读取的图片");
        }
    };

    const generate = async () => {
        if (generationStartRef.current) return;
        generationStartRef.current = true;
        try {
            const agentTaskId = agentTaskIdRef.current;
            agentTaskIdRef.current = undefined;
            const text = prompt.trim();
            if (!text && referenceMode === "normal") {
                message.error("请输入生图提示词");
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "请输入生图提示词" });
                return;
            }
            const activeReferences = requestReferences();
            if (referenceMode === "competitor" && (!competitorReferences.length || !productReferences.length)) {
                message.error("请先上传竞品图和我的商品图");
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "请先上传竞品图和我的商品图" });
                return;
            }
            if (referenceMode === "detail" && !references.length) {
                message.error("请先添加商品参考图");
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "请先添加商品参考图" });
                return;
            }
            if (!isAiConfigReady(effectiveConfig, model)) {
                message.warning("请先完成生图模型配置");
                openConfigDialog(true);
                return;
            }
            if (referenceMode === "detail" && !isAiConfigReady(effectiveConfig, detailPlannerModel)) {
                message.warning("请先完成默认文本模型配置");
                openConfigDialog(true);
                return;
            }
            try {
                if (referenceMode === "detail") {
                    try {
                        await getGenerationReady("text", detailPlannerModel);
                    } catch (error) {
                        throw new Error(`详情图第 1 步配置失败：文本视觉策划模型或文本渠道未配置。${error instanceof Error ? error.message : ""}`);
                    }
                }
                try {
                    await getGenerationReady("image", model);
                } catch (error) {
                    throw new Error(`详情图第 2 步配置失败：最终生图模型或生图渠道未配置。${error instanceof Error ? error.message : ""}`);
                }
            } catch (error) {
                const detail = error instanceof Error ? error.message : "详情图执行配置未完成";
                message.error(detail);
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: detail });
                return;
            }
            let detailPlannerPrompt = "";
            let detailGenerationPrompt = "";
            if (referenceMode === "detail") {
                const detailPrompt = parseDetailPromptConfig(await getSystemPromptContent("image.detail"));
                detailPlannerPrompt = detailPrompt.planner;
                detailGenerationPrompt = detailPrompt.generation;
                if (!detailPlannerPrompt || !detailGenerationPrompt) {
                    const detail = "详情图内置提示词未启用或内容为空，请联系管理员配置。";
                    message.error(detail);
                    if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: detail });
                    return;
                }
            }
            await warnAdminIfCompetitorPromptMissing();
            const snapshot = buildRequestSnapshot();
            if (!snapshot) {
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "生图参数无效" });
                return;
            }
            let featureOrderId = "";
            try {
                const requestedCount = referenceMode === "detail" ? 1 : generationCount;
                featureOrderId = (await startImageFeatureOrder(featureCode, requestedCount, nanoid())).id;
            } catch (error) {
                const detail = error instanceof Error ? error.message : "创建功能订单失败";
                message.error(detail);
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: detail });
                return;
            }
            const batchStartedAt = performance.now();
            setElapsedMs(0);
            setStartedAt(batchStartedAt);
            setRunning(true);
            setGenerationStage(referenceMode === "detail" ? "planning" : "generating");
            setPreviewLog(null);
            setResults(Array.from({ length: referenceMode === "detail" ? 1 : generationCount }, () => ({ id: nanoid(), status: "pending" })));
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "running", error: undefined });

            let detailPlan = "";
            
            if (referenceMode === "detail") {
                try {
                    detailPlan = await createDetailPlan(effectiveConfig, detailPlannerModel, text, activeReferences, featureOrderId, detailPlannerPrompt, detailColumns);
                } catch (error) {
                    await completeImageFeatureOrder(featureOrderId, 0);
                    const detail = `详情图第 1 步失败：商品图片理解与视觉策划未完成。${error instanceof Error ? error.message : ""}`;
                    setResults([{ id: nanoid(), status: "failed", error: detail }]);
                    message.error(detail);
                    if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: detail });
                    return;
                }
                setGenerationStage("generating");
            }
            if (referenceMode === "detail") snapshot.text = buildDetailImagePrompt(detailGenerationPrompt, text, detailPlan.slice(0, 6000), detailColumns);

            const result = await Promise.allSettled(Array.from({ length: generationCount }, (_, index) => runGenerationSlot(index, snapshot, featureOrderId)));
            const successImages = result.filter((item): item is PromiseFulfilledResult<GeneratedImage> => item.status === "fulfilled").map((item) => item.value);
            const successCount = successImages.length;
            await completeImageFeatureOrder(featureOrderId, successCount);
            const order = await getGenerationOrder(featureOrderId).catch(() => undefined);
            const awaitingResult = successCount === 0 && (order?.status === "submitted" || order?.status === "processing" || (order?.status === "completed" && (order.successfulCount || 0) > 0));
            const failCount = (referenceMode === "detail" ? 1 : generationCount) - successCount;
            const failed = result.find((item): item is PromiseRejectedResult => item.status === "rejected");
            const error = failed?.reason instanceof Error ? failed.reason.message : failCount ? "生成失败" : undefined;
            if (successImages.length) setResults(successImages.map((image) => ({ id: image.id, status: "success", image })));
            if (!successImages.length && failed) setResults([{ id: nanoid(), status: awaitingResult ? "recovering" : "failed", error }]);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: successCount ? "succeeded" : "failed", successCount, failCount, error: successCount || awaitingResult ? undefined : error });

            try {
            const logImages = await Promise.all(
                successImages.map(async (image) => {
                    const stored = await uploadImage(image.dataUrl);
                    return { ...image, dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType };
                }),
            );
            saveLog(
                buildLog({
                    prompt: text,
                    model,
                    config: { ...snapshot.config, count: String(generationCount) },
                    references: snapshot.references,
                    referenceMode: snapshot.mode,
                    competitorReferences: snapshot.competitorReferences,
                    productReferences: snapshot.productReferences,
                    durationMs: performance.now() - batchStartedAt,
                    successCount,
                    failCount,
                    status: successCount ? "成功" : awaitingResult ? "待恢复" : "失败",
                    images: logImages,
                }),
            );
            successCount ? message.success("图片已生成") : awaitingResult ? message.warning("上游已接收本次生成，结果仍在确认中，请不要重复生成") : message.error(failed?.reason instanceof Error ? failed.reason.message : "生成失败");
            } finally {
                setRunning(false);
                setGenerationStage(null);
            }
        } finally {
            generationStartRef.current = false;
            setRunning(false);
            setGenerationStage(null);
        }
    };

    // 响应 Agent 面板下发的生图命令：填入提示词，并按需自动触发生成。
    useEffect(() => {
        if (!imageCommand || imageCommand.nonce === processedCommandRef.current) return;
        processedCommandRef.current = imageCommand.nonce;
        clearImageCommand();
        if (typeof imageCommand.prompt === "string") setPrompt(imageCommand.prompt);
        if (imageCommand.run && running) {
            if (imageCommand.taskId) updateAgentTask(imageCommand.taskId, { status: "failed", error: "生图工作台已有任务正在运行" });
            return;
        }
        if (imageCommand.run) {
            agentTaskIdRef.current = imageCommand.taskId;
            setAutoRunToken((value) => value + 1);
        }
    }, [imageCommand, clearImageCommand, running, updateAgentTask]);

    useEffect(() => {
        if (!autoRunToken) return;
        void generate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoRunToken]);

    const downloadImage = (image: GeneratedImage, index: number) => {
        saveAs(image.dataUrl, `image-${index + 1}.png`);
    };

    const addResultToReferences = async (image: GeneratedImage, index: number) => {
        const stored = await uploadImage(image.dataUrl);
        setReferences((value) => [...value, { id: nanoid(), name: `result-${index + 1}.png`, type: stored.mimeType, dataUrl: stored.url, storageKey: stored.storageKey }]);
        message.success("已加入参考图");
    };

    const saveResultToAssets = async (image: GeneratedImage, index: number) => {
        const stored = await uploadImage(image.dataUrl);
        addAsset({
            kind: "image",
            title: `生成结果 ${index + 1}`,
            coverUrl: stored.url,
            tags: [],
            source: "生图工作台",
            data: { dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType },
            metadata: { source: "image-page", prompt },
        });
        message.success("已加入我的资产");
    };

    const insertPickedAsset = async (payload: InsertAssetPayload) => {
        if (payload.kind === "text") {
            setPrompt(payload.content);
        } else if (payload.kind === "image") {
            const stored = await uploadImage(payload.dataUrl);
            setReferences((value) => [...value, { id: nanoid(), name: payload.title, type: stored.mimeType, dataUrl: stored.url, storageKey: stored.storageKey }]);
        } else {
            message.warning("生图工作台只能使用文本或图片资产");
        }
        setAssetPickerOpen(false);
    };

    const createSession = () => {
        setPrompt("");
        setReferences([]);
        setReferenceMode("normal");
        setDetailColumns(4);
        setCompetitorReferences([]);
        setProductReferences([]);
        setDragReferenceTarget("normal");
        setUploadTarget("normal");
        setResults([]);
        setElapsedMs(0);
        setStartedAt(0);
        setSelectedLogIds([]);
        setPreviewLog(null);
    };

    const deleteSelectedLogs = () => {
        const imageKeys = logs.filter((log) => selectedLogIds.includes(log.id)).flatMap((log) => log.images.map((image) => image.storageKey).filter((key): key is string => Boolean(key)));
        void Promise.all([deleteStoredImages(imageKeys), ...selectedLogIds.map((id) => logStore.removeItem(id))]).then(refreshLogs);
        if (previewLog && selectedLogIds.includes(previewLog.id)) {
            setPreviewLog(null);
            setResults([]);
        }
        setSelectedLogIds([]);
        setDeleteConfirmOpen(false);
    };

    const saveLog = (log: GenerationLog) => {
        void logStore.setItem(log.id, serializeLog(log)).then(refreshLogs);
    };

    const refreshLogs = async () => setLogs(await readStoredLogs());

    const previewGenerationLog = async (log: GenerationLog) => {
        setPreviewLog(log);
        setLogsOpen(false);
        setPrompt(log.prompt);
        setReferenceMode(log.referenceMode || "normal");
        setReferences(log.referenceMode === "competitor" ? [] : log.references || []);
        setCompetitorReferences(log.competitorReferences || []);
        setProductReferences(log.productReferences || []);
        if (log.config.imageModel || log.model) updateConfig("imageModel", log.config.imageModel || log.model);
        if (log.config.quality) updateConfig("quality", log.config.quality);
        if (log.config.size) updateConfig("size", log.config.size);
        if (log.config.count) updateConfig("count", log.config.count);
        setResults(log.images.map((image) => ({ id: image.id, status: "success", image })));
    };

    const buildRequestSnapshot = () => {
        const text = prompt.trim();
        if (!text && referenceMode === "normal") {
            message.error("请输入生图提示词");
            return null;
        }
        if (!isAiConfigReady(effectiveConfig, model)) {
            message.warning("请先完成配置");
            openConfigDialog(true);
            return null;
        }
        if (referenceMode === "competitor" && (!competitorReferences.length || !productReferences.length)) {
            message.error("请先上传竞品图和我的商品图");
            return null;
        }
        if (referenceMode === "detail" && !references.length) {
            message.error("请先添加商品参考图");
            return null;
        }
        return {
            text,
            config: referenceMode === "detail" ? { ...effectiveConfig, model, count: "1", quality: "auto", background: "" } : { ...effectiveConfig, model, count: "1" },
            references: requestReferences(),
            mode: referenceMode,
            competitorReferences: [...competitorReferences],
            productReferences: [...productReferences],
        };
    };

    const runGenerationSlot = async (index: number, snapshot: { text: string; config: AiConfig; references: ReferenceImage[]; mode: ReferenceMode }, featureOrderId: string) => {
        const itemStartedAt = performance.now();
        try {
            const options = { ...(snapshot.mode === "competitor" ? { builtinPromptKey: "image.competitor_remix" } : {}), featureOrderId, ...(snapshot.mode === "detail" ? { finalFeatureOrder: true } : {}) };
            const result = snapshot.references.length ? await requestEdit(snapshot.config, snapshot.text, snapshot.references, undefined, options) : await requestGeneration(snapshot.config, snapshot.text, options);
            const image = result[0];
            if (!image) throw new Error("接口没有返回图片");
            const meta = await readImageMeta(image.dataUrl);
            const nextImage = { id: image.id, dataUrl: image.dataUrl, durationMs: performance.now() - itemStartedAt, width: meta.width, height: meta.height, bytes: getDataUrlByteSize(image.dataUrl) };
            setResults((value) => updateResultAt(value, index, { status: "success", image: nextImage }));
            return nextImage;
        } catch (error) {
            const detail = error instanceof Error ? error.message : "生成失败";
            const order = await getGenerationOrder(featureOrderId).catch(() => undefined);
            const awaitingResult = order?.status === "submitted" || order?.status === "processing" || (order?.status === "completed" && (order.successfulCount || 0) > 0);
            const displayMessage = order?.status === "completed" ? "图片已生成并完成计费，但当前页面未能取得图片结果。请不要重复生成，可在使用日志查看订单状态。" : "上游已接收本次生成，结果仍在确认中。请不要重复生成，可稍后在使用日志查看订单状态。";
            const failureMessage = snapshot.mode === "detail" ? `详情图第 2 步失败：最终详情图生成未完成。${detail}` : detail;
            setResults((value) => updateResultAt(value, index, awaitingResult ? { status: "recovering", error: displayMessage } : { status: "failed", error: failureMessage }));
            throw error;
        }
    };

    const retryResult = async (index: number) => {
        const snapshot = buildRequestSnapshot();
        if (!snapshot) return;
        if (snapshot.mode === "detail" && !isAiConfigReady(effectiveConfig, detailPlannerModel)) {
            message.warning("请先完成默认文本模型配置");
            openConfigDialog(true);
            return;
        }
        try {
            const checks = [getGenerationReady("image", snapshot.config.model)];
            if (snapshot.mode === "detail") checks.push(getGenerationReady("text", detailPlannerModel));
            await Promise.all(checks);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "执行模型未配置");
            return;
        }
        let detailPlannerPrompt = "";
        let detailGenerationPrompt = "";
        if (snapshot.mode === "detail") {
            const detailPrompt = parseDetailPromptConfig(await getSystemPromptContent("image.detail"));
            detailPlannerPrompt = detailPrompt.planner;
            detailGenerationPrompt = detailPrompt.generation;
            if (!detailPlannerPrompt || !detailGenerationPrompt) {
                message.error("详情图内置提示词未启用或内容为空，请联系管理员配置。");
                return;
            }
        }
        let featureOrderId = "";
        try {
            featureOrderId = (await startImageFeatureOrder(snapshot.mode === "detail" ? "image.detail" : snapshot.mode === "competitor" ? "image.competitor" : "image.normal", 1, nanoid())).id;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "创建功能订单失败");
            return;
        }
        const retryStartedAt = performance.now();
        setElapsedMs(0);
        setStartedAt(retryStartedAt);
        setRunning(true);
        setGenerationStage(snapshot.mode === "detail" ? "planning" : "generating");
        setPreviewLog(null);
        setResults((value) => updateResultAt(value, index, { status: "pending", error: undefined, image: undefined }));
        if (snapshot.mode === "detail") {
            try {
                const planContent = await createDetailPlan(effectiveConfig, detailPlannerModel, snapshot.text, snapshot.references, featureOrderId, detailPlannerPrompt, detailColumns);
                snapshot.text = buildDetailImagePrompt(detailGenerationPrompt, snapshot.text, planContent.slice(0, 6000), detailColumns);
                setGenerationStage("generating");
            } catch (error) {
                await completeImageFeatureOrder(featureOrderId, 0);
                const detail = `详情图第 1 步失败：商品图片理解与视觉策划未完成。${error instanceof Error ? error.message : ""}`;
                setResults((value) => updateResultAt(value, index, { status: "failed", error: detail }));
                message.error(detail);
                setRunning(false);
                setGenerationStage(null);
                return;
            }
            setGenerationStage("generating");
        }
        try {
            const image = await runGenerationSlot(index, snapshot, featureOrderId);
            await completeImageFeatureOrder(featureOrderId, 1);
            featureOrderId = "";
            const stored = await uploadImage(image.dataUrl);
            const logImage = { ...image, dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType };
            setResults((value) => updateResultAt(value, index, { image: { ...image, dataUrl: stored.url, storageKey: stored.storageKey } }));
            saveLog(
                buildLog({
                    prompt: snapshot.text,
                    model,
                    config: { ...snapshot.config, count: "1" },
                    references: snapshot.references,
                    referenceMode: snapshot.mode,
                    competitorReferences: snapshot.competitorReferences,
                    productReferences: snapshot.productReferences,
                    durationMs: performance.now() - retryStartedAt,
                    successCount: 1,
                    failCount: 0,
                    status: "成功",
                    images: [logImage],
                }),
            );
            message.success("重试成功");
        } catch {
            // runGenerationSlot 已经把结果状态更新为 failed
        } finally {
            if (featureOrderId) await completeImageFeatureOrder(featureOrderId, 0);
            setRunning(false);
            setGenerationStage(null);
        }
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
            <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[300px_minmax(0,1fr)] lg:overflow-hidden xl:grid-cols-[320px_minmax(0,1fr)]">
                <aside className="thin-scrollbar hidden min-h-0 overflow-y-auto rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:block">
                    <LogPanel
                        logs={logs}
                        selectedLogIds={selectedLogIds}
                        activeLogId={previewLog?.id}
                        onSelectedLogIdsChange={setSelectedLogIds}
                        onCreateSession={createSession}
                        onDeleteSelected={() => setDeleteConfirmOpen(true)}
                        onPreviewLog={(log) => void previewGenerationLog(log)}
                    />
                </aside>

                <section className="grid gap-3 lg:min-h-0 lg:overflow-hidden xl:grid-cols-[420px_minmax(0,1fr)]">
                    <div className="thin-scrollbar flex flex-col rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:min-h-0 lg:overflow-y-auto">
                        <div>
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h1 className="text-2xl font-semibold text-stone-950 dark:text-stone-100">生图工作台</h1>
                                </div>
                                <div className="flex shrink-0 gap-2 lg:hidden">
                                    <Button icon={<History className="size-4" />} onClick={() => setLogsOpen(true)}>
                                        记录
                                    </Button>
                                    <Button icon={<SlidersHorizontal className="size-4" />} onClick={() => setSettingsOpen(true)}>
                                        参数
                                    </Button>
                                </div>
                            </div>
                        </div>

                        <div className="mt-6 space-y-5">
                            <div className="grid grid-cols-3 border-b border-stone-200 text-sm dark:border-stone-800">
                                <button type="button" className={`relative px-2 pb-3 font-medium transition ${referenceMode === "normal" ? "text-stone-950 dark:text-stone-100" : "text-stone-400 hover:text-stone-700 dark:text-stone-500 dark:hover:text-stone-300"}`} onClick={() => setReferenceMode("normal")}>
                                    普通生图
                                    {referenceMode === "normal" ? <span className="absolute inset-x-3 bottom-0 h-px bg-current" /> : null}
                                </button>
                                <button type="button" className={`relative px-2 pb-3 font-medium transition ${referenceMode === "competitor" ? "text-stone-950 dark:text-stone-100" : "text-stone-400 hover:text-stone-700 dark:text-stone-500 dark:hover:text-stone-300"}`} onClick={() => setReferenceMode("competitor")}>
                                    竞品复刻
                                    {referenceMode === "competitor" ? <span className="absolute inset-x-3 bottom-0 h-px bg-current" /> : null}
                                </button>
                                <button type="button" className={`relative px-2 pb-3 font-medium transition ${referenceMode === "detail" ? "text-stone-950 dark:text-stone-100" : "text-stone-400 hover:text-stone-700 dark:text-stone-500 dark:hover:text-stone-300"}`} onClick={() => setReferenceMode("detail")}>
                                    详情图生成
                                    {referenceMode === "detail" ? <span className="absolute inset-x-3 bottom-0 h-px bg-current" /> : null}
                                </button>
                            </div>

                            <div>
                                <div className="mb-2 flex items-center justify-between gap-3">
                                    <span className="text-base font-semibold">{referenceMode === "competitor" ? "补充提示词（可选）" : referenceMode === "detail" ? "产品描述和需求（可选）" : "提示词"}</span>
                                    <div className="flex gap-2">
                                        <Button size="small" icon={<BookOpen className="size-3.5" />} onClick={() => setPromptDialogOpen(true)}>
                                            查看提示词库
                                        </Button>
                                        <Button size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => setAssetPickerOpen(true)}>
                                            查看我的资产
                                        </Button>
                                    </div>
                                </div>
                                <Input.TextArea
                                    value={prompt}
                                    onChange={(event) => setPrompt(event.target.value)}
                                    rows={referenceMode === "competitor" ? 4 : referenceMode === "detail" ? 6 : 7}
                                    placeholder={referenceMode === "competitor" ? "例如：改为暖色背景，突出商品材质，保留简洁促销氛围" : referenceMode === "detail" ? "可以不填写，系统会根据商品参考图自动识别品类、卖点、场景和视觉风格" : "描述画面主体、风格、构图、光线和用途"}
                                />
                                {referenceMode === "competitor" ? <div className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">会在管理员配置的默认复刻规则基础上追加本次要求。</div> : null}
                                {referenceMode === "detail" ? <div className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">不填写时系统将完全根据参考图自动策划；填写内容只用于补充指定风格、卖点或使用场景。</div> : null}
                            </div>

                            <div className="min-w-0">
                                <div className="mb-2 flex items-center justify-between gap-3">
                                    <span className="text-base font-semibold">{referenceMode === "detail" ? "商品参考图" : "参考图"}</span>
                                    {referenceMode !== "competitor" ? <div className="flex gap-2">
                                        <Button size="small" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void addReferencesFromClipboard()}>
                                            剪切板
                                        </Button>
                                        <Button
                                            size="small"
                                            icon={<Upload className="size-3.5" />}
                                            onClick={() => {
                                                setUploadTarget("normal");
                                                fileInputRef.current?.click();
                                            }}
                                        >
                                            上传
                                        </Button>
                                    </div> : null}
                                </div>
                                {referenceMode !== "competitor" ? (
                                    <div
                                        className={`hover-scrollbar hover-scrollbar-hint relative flex min-h-24 w-full min-w-0 max-w-full gap-2 overflow-x-scroll overflow-y-hidden rounded-lg border border-dashed p-2 pb-3 overscroll-x-contain transition-colors ${isReferenceDragActive && dragReferenceTarget === "normal" ? "border-stone-900 bg-stone-100/80 dark:border-stone-100 dark:bg-stone-900/80" : "border-stone-300 dark:border-stone-700"}`}
                                        onDragEnter={(event) => {
                                            event.preventDefault();
                                            dragDepthRef.current += 1;
                                            setDragReferenceTarget("normal");
                                            if (event.dataTransfer.types.includes("Files")) setIsReferenceDragActive(true);
                                        }}
                                        onDragOver={(event) => {
                                            event.preventDefault();
                                            event.dataTransfer.dropEffect = "copy";
                                        }}
                                        onDragLeave={(event) => {
                                            event.preventDefault();
                                            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
                                            if (!dragDepthRef.current) setIsReferenceDragActive(false);
                                        }}
                                        onDrop={(event) => {
                                            event.preventDefault();
                                            dragDepthRef.current = 0;
                                            setIsReferenceDragActive(false);
                                            void addReferences(event.dataTransfer.files, "normal");
                                        }}
                                        onWheel={(event) => {
                                            if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
                                            event.preventDefault();
                                            event.currentTarget.scrollLeft += event.deltaY;
                                        }}
                                    >
                                        {references.map((item, index) => (
                                            <div key={item.id} className="group relative size-20 shrink-0 overflow-hidden rounded-md border border-stone-200 dark:border-stone-800">
                                                <img src={item.dataUrl} alt={item.name} className="size-full object-cover" />
                                                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{imageReferenceLabel(index)}</span>
                                                <ReferenceOrderButtons index={index} total={references.length} onMove={(offset) => setReferences((value) => moveListItem(value, index, offset))} />
                                                <button
                                                    type="button"
                                                    className="absolute right-1 top-1 hidden size-6 items-center justify-center rounded bg-black/60 text-white group-hover:flex"
                                                    onClick={() => setReferences((value) => value.filter((ref) => ref.id !== item.id))}
                                                    aria-label="移除参考图"
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                        {!references.length ? <div className="flex min-w-full items-center justify-center text-sm text-stone-500">{isReferenceDragActive && dragReferenceTarget === "normal" ? "松开即可添加参考图" : "暂无参考图，可将图片拖到这里"}</div> : null}
                                    </div>
                                ) : (
                                    <div className="grid gap-2">
                                        <CompetitorReferenceBox title="竞品图" description="只参考构图、排版、背景和促销氛围" target="competitor" items={competitorReferences} active={isReferenceDragActive && dragReferenceTarget === "competitor"} onPaste={addReferencesFromClipboard} onUpload={(target) => { setUploadTarget(target); fileInputRef.current?.click(); }} onDrop={addReferences} onDragState={(active, target) => { setDragReferenceTarget(target); setIsReferenceDragActive(active); }} onRemove={(id) => setCompetitorReferences((value) => value.filter((item) => item.id !== id))} />
                                        <CompetitorReferenceBox title="我的商品图" description="最终成品的商品主体只来自这里" target="product" items={productReferences} active={isReferenceDragActive && dragReferenceTarget === "product"} onPaste={addReferencesFromClipboard} onUpload={(target) => { setUploadTarget(target); fileInputRef.current?.click(); }} onDrop={addReferences} onDragState={(active, target) => { setDragReferenceTarget(target); setIsReferenceDragActive(active); }} onRemove={(id) => setProductReferences((value) => value.filter((item) => item.id !== id))} />
                                    </div>
                                )}
                            </div>

                            <div className="flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm dark:border-stone-800 dark:bg-stone-900 sm:hidden">
                                <span className="truncate text-stone-500 dark:text-stone-400">
                                    {referenceMode === "detail" ? `${modelOptionLabel(effectiveConfig, model)} · 固定750px成品宽度 / ${detailColumns}列连贯总览 · ${effectiveConfig.size}` : `${modelOptionLabel(effectiveConfig, model)} · ${effectiveConfig.size} · ${effectiveConfig.quality}`}
                                </span>
                                <Button size="small" type="text" icon={<SlidersHorizontal className="size-4" />} onClick={() => setSettingsOpen(true)}>
                                    调整
                                </Button>
                            </div>

                            <div className="hidden gap-4 sm:grid sm:grid-cols-2">
                                <GenerationSettings config={effectiveConfig} model={model} mode={referenceMode} detailColumns={detailColumns} onDetailColumnsChange={setDetailColumns} updateConfig={updateConfig} openConfigDialog={openConfigDialog} />
                            </div>
                        </div>

                        <div className="mt-auto pt-6">
                            <Button type="primary" size="large" block icon={<Sparkles className="size-4" />} loading={running} disabled={!canGenerate || running} onClick={() => void generate()}>
                                {generateButtonLabel}
                            </Button>
                        </div>
                    </div>

                    <div className="thin-scrollbar rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:min-h-0 lg:overflow-y-auto lg:p-5">
                        <div className="mb-4 flex items-center justify-between gap-3">
                            <div>
                                <h2 className="text-xl font-semibold">生成结果</h2>
                            </div>
                            {running ? <Tag className="m-0 px-2 py-1">{generationStageLabel} · {formatDuration(elapsedMs)}</Tag> : null}
                        </div>
                        {results.length ? (
                            <div className={referenceMode === "detail" ? "space-y-5" : "grid gap-4 sm:grid-cols-2 2xl:grid-cols-3"}>
                                {results.map((result, index) =>
                                    result.status === "success" && result.image ? (
                                        referenceMode === "detail" ? <DetailMasterCard key={result.id} image={result.image} onDownload={downloadImage} /> : <ResultImageCard key={result.id} image={result.image} index={index} onEdit={addResultToReferences} onDownload={downloadImage} onSaveAsset={saveResultToAssets} />
                                    ) : result.status === "recovering" ? (
                                        <RecoveredImageCard key={result.id} detail={result.error} />
                                    ) : result.status === "failed" ? (
                                        <FailedImageCard key={result.id} error={result.error || "生成失败"} onRetry={() => retryResult(index)} />
                                    ) : (
                                        <PendingImageCard key={result.id} label={generationStageLabel} />
                                    ),
                                )}
                            </div>
                        ) : (
                            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-lg border border-dashed border-stone-300 text-center dark:border-stone-700 lg:min-h-[560px]">
                                <ImagePlus className="mb-4 size-11 text-stone-400" />
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有生成图片" />
                            </div>
                        )}
                    </div>
                </section>
            </main>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addReferences(event.target.files, uploadTarget);
                    setUploadTarget(referenceMode === "competitor" ? "product" : "normal");
                    event.target.value = "";
                }}
            />
            <Drawer title="生成记录" placement="bottom" size="large" open={logsOpen} onClose={() => setLogsOpen(false)}>
                <LogPanel
                    logs={logs}
                    selectedLogIds={selectedLogIds}
                    activeLogId={previewLog?.id}
                    onSelectedLogIdsChange={setSelectedLogIds}
                    onCreateSession={createSession}
                    onDeleteSelected={() => setDeleteConfirmOpen(true)}
                    onPreviewLog={(log) => void previewGenerationLog(log)}
                />
            </Drawer>
            <Drawer title="参数" placement="bottom" size="82vh" open={settingsOpen} onClose={() => setSettingsOpen(false)}>
                <div className="grid grid-cols-2 gap-3 pb-4">
                    <GenerationSettings config={effectiveConfig} model={model} mode={referenceMode} detailColumns={detailColumns} onDetailColumnsChange={setDetailColumns} updateConfig={updateConfig} openConfigDialog={openConfigDialog} />
                </div>
            </Drawer>
            <PromptSelectDialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen} onSelect={setPrompt} />
            <AssetPickerModal open={assetPickerOpen} defaultTab="my-assets" onInsert={(payload) => void insertPickedAsset(payload)} onClose={() => setAssetPickerOpen(false)} />
            <Modal title="删除生成记录" open={deleteConfirmOpen} onCancel={() => setDeleteConfirmOpen(false)} onOk={deleteSelectedLogs} okText="删除" okButtonProps={{ danger: true }} cancelText="取消">
                确定删除选中的 {selectedLogIds.length} 条生成记录吗？
            </Modal>
        </div>
    );
}

function GenerationSettings({ config, model, mode, detailColumns, onDetailColumnsChange, updateConfig, openConfigDialog }: { config: AiConfig; model: string; mode: ReferenceMode; detailColumns: DetailColumnCount; onDetailColumnsChange: (value: DetailColumnCount) => void; updateConfig: UpdateAiConfig; openConfigDialog: (shouldPromptContinue?: boolean) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <>
            <label className="col-span-2 block min-w-0 sm:col-span-1">
                <span className="mb-1.5 block text-sm font-semibold sm:mb-2 sm:text-base">模型</span>
                <ModelPicker config={config} value={model} onChange={(value) => updateConfig("imageModel", value)} capability="image" fullWidth onMissingConfig={() => openConfigDialog(false)} />
            </label>
            {mode === "detail" ? (
                <div className="col-span-2 space-y-4">
                    <div className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-3 dark:border-stone-800 dark:bg-stone-900">
                        <div className="text-sm font-semibold">详情图总览规格</div>
                        <div className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">整套模块按连续购买叙事生成，成品宽度统一固定为 750px，仅允许高度变化。总览中的每列宽度完全一致，模块按首屏、卖点、证据、场景和品质收尾依次衔接。</div>
                        <div className="mt-3">
                            <div className="mb-2 text-xs font-medium text-stone-600 dark:text-stone-300">总览列数</div>
                            <div className="grid grid-cols-3 gap-2">
                                {([3, 4, 5] as DetailColumnCount[]).map((columns) => (
                                    <button key={columns} type="button" className="h-9 rounded-lg border text-sm transition hover:opacity-80" style={{ background: detailColumns === columns ? theme.toolbar.activeBg : "transparent", borderColor: detailColumns === columns ? theme.node.activeStroke : theme.node.stroke, color: theme.node.text }} onClick={() => onDetailColumnsChange(columns)}>
                                        {columns} 列{columns === 4 ? " · 推荐" : ""}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                    <ImageSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="space-y-4" maxCount={1} showQuality={false} showBackground={false} showCount={false} />
                </div>
            ) : (
                <div className="col-span-2">
                    <ImageSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="space-y-4" maxCount={10} />
                </div>
            )}
        </>
    );
}

function DetailMasterCard({ image, onDownload }: { image: GeneratedImage; onDownload: (image: GeneratedImage, index: number) => void }) {
    return (
        <div className="overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
            <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_220px]">
                <Image src={image.dataUrl} alt="详情图总览母图" className="max-h-[720px] w-full object-contain" />
                <div className="flex flex-col justify-between gap-5">
                    <div>
                        <Tag color="gold" className="m-0">固定宽度 · 连贯详情模块</Tag>
                        <div className="mt-3 text-base font-semibold">整套详情视觉初稿</div>
                        <div className="mt-2 text-sm leading-6 text-stone-500 dark:text-stone-400">所有模块以 750px 固定宽度规划，通过不同高度形成层级；商品、配色、文案语气和内容顺序保持连贯，后续可独立分割和高清导出。</div>
                        <div className="mt-3 text-xs text-stone-500 dark:text-stone-400">{image.width}×{image.height} · {formatBytes(image.bytes)} · {formatDuration(image.durationMs)}</div>
                    </div>
                    <Button block icon={<Download className="size-4" />} onClick={() => onDownload(image, 0)}>下载总览大图</Button>
                </div>
            </div>
        </div>
    );
}

function ResultImageCard({
    image,
    index,
    onEdit,
    onDownload,
    onSaveAsset,
}: {
    image: GeneratedImage;
    index: number;
    onEdit: (image: GeneratedImage, index: number) => void;
    onDownload: (image: GeneratedImage, index: number) => void;
    onSaveAsset: (image: GeneratedImage, index: number) => void;
}) {
    return (
        <div className="overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
            <Image src={image.dataUrl} alt={`生成结果 ${index + 1}`} className="aspect-square object-cover" />
            <div className="space-y-2 border-t border-stone-200 px-3 py-2.5 dark:border-stone-800">
                <div className="flex min-w-0 gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                    <span>
                        {image.width}x{image.height}
                    </span>
                    <span>{formatBytes(image.bytes)}</span>
                    <span>{formatDuration(image.durationMs)}</span>
                </div>
                <div className="grid min-w-0 grid-cols-3 gap-2">
                    <Tooltip title="添加到资产">
                        <Button className={RESULT_ACTION_BUTTON_CLASS} size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => void onSaveAsset(image, index)}>
                            添加到资产
                        </Button>
                    </Tooltip>
                    <Tooltip title="加入参考图">
                        <Button className={RESULT_ACTION_BUTTON_CLASS} size="small" icon={<PenLine className="size-3.5" />} onClick={() => void onEdit(image, index)}>
                            加入参考图
                        </Button>
                    </Tooltip>
                    <Tooltip title="下载">
                        <Button className={RESULT_ACTION_BUTTON_CLASS} size="small" icon={<Download className="size-3.5" />} onClick={() => onDownload(image, index)}>
                            下载
                        </Button>
                    </Tooltip>
                </div>
            </div>
        </div>
    );
}

function PendingImageCard({ label = "正在生成图片" }: { label?: string }) {
    return (
        <div className="relative aspect-square overflow-hidden rounded-lg border border-dashed border-stone-300 bg-stone-50 dark:border-stone-700 dark:bg-stone-900">
            <div
                className="absolute inset-0 opacity-60"
                style={{
                    backgroundImage: "radial-gradient(circle, rgba(120,113,108,0.35) 1.4px, transparent 1.6px)",
                    backgroundSize: "16px 16px",
                }}
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                <LoaderCircle className="size-6 animate-spin" />
                <span>{label}</span>
            </div>
        </div>
    );
}

function FailedImageCard({ error, onRetry }: { error: string; onRetry: () => void }) {
    return (
        <div className="overflow-hidden rounded-lg border border-red-200 bg-red-50 dark:border-red-950 dark:bg-red-950/20">
            <div className="flex aspect-square flex-col items-center justify-center gap-3 p-5 text-center">
                <div className="text-sm font-medium text-red-600 dark:text-red-300">生成失败</div>
                <Typography.Paragraph ellipsis={{ rows: 4 }} className="!mb-0 !text-xs !text-red-500 dark:!text-red-300">
                    {error}
                </Typography.Paragraph>
            </div>
            <div className="flex justify-end border-t border-red-200 p-3 dark:border-red-950">
                <Button size="small" danger onClick={onRetry}>
                    重试
                </Button>
            </div>
        </div>
    );
}

function updateResultAt(results: GenerationResult[], index: number, next: Partial<GenerationResult>) {
    return results.map((item, itemIndex) => (itemIndex === index ? { ...item, ...next } : item));
}

function LogPanel({
    logs,
    selectedLogIds,
    activeLogId,
    onSelectedLogIdsChange,
    onCreateSession,
    onDeleteSelected,
    onPreviewLog,
}: {
    logs: GenerationLog[];
    selectedLogIds: string[];
    activeLogId?: string;
    onSelectedLogIdsChange: (ids: string[]) => void;
    onCreateSession: () => void;
    onDeleteSelected: () => void;
    onPreviewLog: (log: GenerationLog) => void;
}) {
    const allSelected = Boolean(logs.length) && selectedLogIds.length === logs.length;
    const toggleAll = () => onSelectedLogIdsChange(allSelected ? [] : logs.map((log) => log.id));

    return (
        <>
            <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                    <h2 className="text-base font-semibold">生成记录</h2>
                </div>
                <Tag className="m-0">{logs.length}</Tag>
            </div>
            <div className="mb-4 flex flex-wrap gap-2">
                <Button size="small" icon={<Plus className="size-3.5" />} onClick={onCreateSession}>
                    新建
                </Button>
                <Button size="small" icon={<CheckSquare className="size-3.5" />} disabled={!logs.length} onClick={toggleAll}>
                    {allSelected ? "取消" : "全选"}
                </Button>
                <Button size="small" danger icon={<Trash2 className="size-3.5" />} disabled={!selectedLogIds.length} onClick={onDeleteSelected}>
                    删除
                </Button>
            </div>
            <div className="space-y-3">
                {logs.map((log) => (
                    <LogCard
                        key={log.id}
                        log={log}
                        selected={selectedLogIds.includes(log.id)}
                        active={activeLogId === log.id}
                        onSelectedChange={(checked) => onSelectedLogIdsChange(checked ? [...selectedLogIds, log.id] : selectedLogIds.filter((id) => id !== log.id))}
                        onClick={() => onPreviewLog(log)}
                    />
                ))}
                {!logs.length ? <div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed border-stone-300 text-center text-sm text-stone-500 dark:border-stone-700">暂无生成记录</div> : null}
            </div>
        </>
    );
}

function LogCard({ log, selected, active, onSelectedChange, onClick }: { log: GenerationLog; selected: boolean; active: boolean; onSelectedChange: (checked: boolean) => void; onClick: () => void }) {
    const thumbnails = (log.thumbnails || []).filter(Boolean).slice(0, 4);

    return (
        <button
            type="button"
            className={`block w-full rounded-lg border p-2 text-left transition ${active ? "border-stone-900 bg-blue-50 dark:border-stone-100 dark:bg-blue-950/20" : "border-stone-200 bg-background hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-900"}`}
            onClick={onClick}
        >
            <div className="grid grid-cols-[minmax(128px,1fr)_auto] gap-2">
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
                    <Checkbox className="mt-0.5" checked={selected} onClick={(event) => event.stopPropagation()} onChange={(event) => onSelectedChange(event.target.checked)} />
                    <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-1.5">
                            <div className="truncate text-sm font-semibold leading-5">{log.title}</div>
                            {log.referenceMode === "competitor" ? <Tag className="m-0 shrink-0 px-1.5 text-[10px]" color="purple">竞品复刻</Tag> : log.referenceMode === "detail" ? <Tag className="m-0 shrink-0 px-1.5 text-[10px]" color="gold">详情图</Tag> : null}
                        </div>
                        {thumbnails.length ? (
                            <div className="mt-2 flex gap-1 overflow-hidden">
                                {thumbnails.map((image, index) => (
                                    <img key={`${log.id}-${index}`} src={image} alt="" className="size-8 shrink-0 rounded-md object-cover" />
                                ))}
                            </div>
                        ) : null}
                    </div>
                </div>
                <div className="grid justify-items-end gap-2">
                    <div className="flex gap-1">
                        <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none" color="blue">
                            成功 {log.successCount ?? log.imageCount}
                        </Tag>
                        {log.failCount ? (
                            <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none" color="red">
                                失败 {log.failCount}
                            </Tag>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap justify-end gap-1">
                        <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{log.imageCount} 张</Tag>
                        <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none" color="green">
                            {formatDuration(log.durationMs)}
                        </Tag>
                    </div>
                    <div className="flex justify-end">
                        <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{log.time}</Tag>
                    </div>
                </div>
            </div>
        </button>
    );
}

async function readStoredLogs() {
    if (typeof window === "undefined") return [];
    try {
        const values: GenerationLog[] = [];
        await logStore.iterate<GenerationLog, void>((value) => {
            values.push(value);
        });
        const logs = await Promise.all(values.map(normalizeLog));
        return logs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch {
        return [];
    }
}

async function normalizeLog(log: Partial<GenerationLog>): Promise<GenerationLog> {
    const references = await Promise.all(
        (log.references || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
        })),
    );
    const competitorReferences = await Promise.all(
        (log.competitorReferences || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
        })),
    );
    const productReferences = await Promise.all(
        (log.productReferences || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
        })),
    );
    const images = await Promise.all(
        (log.images || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
        })),
    );
    const config = normalizeLogConfig(log);
    return {
        id: log.id || nanoid(),
        createdAt: log.createdAt || Date.now(),
        title: log.title || log.model || "未命名",
        prompt: log.prompt || log.title || "",
        time: log.time || new Date().toLocaleString("zh-CN", { hour12: false }),
        model: log.model || config.imageModel || "",
        config,
        references,
        referenceMode: log.referenceMode,
        competitorReferences,
        productReferences,
        durationMs: log.durationMs || 0,
        successCount: log.successCount ?? log.imageCount ?? 0,
        failCount: log.failCount || 0,
        imageCount: log.imageCount || log.successCount || 0,
        size: log.size || config.size || "",
        quality: log.quality || config.quality || "",
        status: log.status || "成功",
        images,
        thumbnails: images.map((image) => image.dataUrl).filter(Boolean),
    };
}

function serializeLog(log: GenerationLog): GenerationLog {
    return {
        ...log,
        references: log.references.map((item) => ({ ...item, dataUrl: item.storageKey ? "" : item.dataUrl })),
        competitorReferences: log.competitorReferences?.map((item) => ({ ...item, dataUrl: item.storageKey ? "" : item.dataUrl })),
        productReferences: log.productReferences?.map((item) => ({ ...item, dataUrl: item.storageKey ? "" : item.dataUrl })),
        images: log.images.map((image) => ({ ...image, dataUrl: image.storageKey ? "" : image.dataUrl })),
        thumbnails: [],
    };
}

function normalizeLogConfig(log: Partial<GenerationLog>): GenerationLogConfig {
    return {
        model: log.config?.model || log.model || "",
        imageModel: log.config?.imageModel || log.model || "",
        quality: log.config?.quality || log.quality || "",
        size: log.config?.size || log.size || "",
        count: log.config?.count || String(log.imageCount || log.successCount || 1),
    };
}

function moveListItem<T>(items: T[], index: number, offset: number) {
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= items.length) return items;
    const next = [...items];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    return next;
}

function RecoveredImageCard({ detail }: { detail?: string }) {
    return (
        <div className="overflow-hidden rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
            <div className="flex aspect-square flex-col items-center justify-center gap-3 p-5 text-center">
                <div className="text-sm font-medium text-amber-700 dark:text-amber-300">结果待恢复</div>
                <Typography.Paragraph ellipsis={{ rows: 4 }} className="!mb-0 !text-xs !text-amber-700 dark:!text-amber-300">
                    {detail || "图片已生成并完成计费，但页面暂未取得结果。"}
                </Typography.Paragraph>
            </div>
        </div>
    );
}

function CompetitorReferenceBox({
    title,
    description,
    target,
    items,
    active,
    onPaste,
    onUpload,
    onDrop,
    onDragState,
    onRemove,
}: {
    title: string;
    description: string;
    target: Extract<ReferenceTarget, "competitor" | "product">;
    items: ReferenceImage[];
    active: boolean;
    onPaste: (target: ReferenceTarget) => void;
    onUpload: (target: ReferenceTarget) => void;
    onDrop: (files: FileList | null, target: ReferenceTarget) => void;
    onDragState: (active: boolean, target: ReferenceTarget) => void;
    onRemove: (id: string) => void;
}) {
    return (
        <div
            className={`rounded-lg border border-dashed p-3 transition-colors ${active ? "border-stone-900 bg-stone-100/80 dark:border-stone-100 dark:bg-stone-900/80" : "border-stone-300 dark:border-stone-700"}`}
            onDragEnter={(event) => {
                event.preventDefault();
                if (event.dataTransfer.types.includes("Files")) onDragState(true, target);
            }}
            onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={(event) => {
                event.preventDefault();
                onDragState(false, target);
            }}
            onDrop={(event) => {
                event.preventDefault();
                onDragState(false, target);
                onDrop(event.dataTransfer.files, target);
            }}
        >
            <div className="mb-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="font-medium">{title}</div>
                    <div className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">{description}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                    <Button size="small" type="text" icon={<ClipboardPaste className="size-3.5" />} onClick={() => onPaste(target)} />
                    <Button size="small" type="text" icon={<Upload className="size-3.5" />} onClick={() => onUpload(target)} />
                </div>
            </div>
            <div className="hover-scrollbar flex min-h-20 gap-2 overflow-x-auto">
                {items.map((item, index) => (
                    <div key={item.id} className="group relative size-20 shrink-0 overflow-hidden rounded-md border border-stone-200 dark:border-stone-800">
                        <img src={item.dataUrl} alt={item.name} className="size-full object-cover" />
                        <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{index + 1}</span>
                        <button type="button" className="absolute right-1 top-1 hidden size-6 items-center justify-center rounded bg-black/60 text-white group-hover:flex" onClick={() => onRemove(item.id)} aria-label="移除参考图">
                            <Trash2 className="size-3.5" />
                        </button>
                    </div>
                ))}
                {!items.length ? <div className="flex min-w-full items-center justify-center text-sm text-stone-500">{active ? "松开即可添加图片" : "拖入图片，或点击右上角上传"}</div> : null}
            </div>
        </div>
    );
}

function ReferenceOrderButtons({ index, total, onMove }: { index: number; total: number; onMove: (offset: number) => void }) {
    if (total <= 1) return null;
    return (
        <div className="absolute inset-x-1 bottom-1 flex justify-between">
            <Button size="small" className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !shadow-sm" icon={<ArrowLeft className="size-3" />} disabled={index <= 0} onClick={() => onMove(-1)} />
            <Button size="small" className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !shadow-sm" icon={<ArrowRight className="size-3" />} disabled={index >= total - 1} onClick={() => onMove(1)} />
        </div>
    );
}

function buildLog({
    prompt,
    model,
    config,
    references,
    referenceMode,
    competitorReferences,
    productReferences,
    durationMs,
    successCount,
    failCount,
    status,
    images,
}: {
    prompt: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    referenceMode?: ReferenceMode;
    competitorReferences?: ReferenceImage[];
    productReferences?: ReferenceImage[];
    durationMs: number;
    successCount: number;
    failCount: number;
    status: GenerationLog["status"];
    images: GeneratedImage[];
}): GenerationLog {
    const logConfig = {
        model: config.model,
        imageModel: config.imageModel,
        quality: config.quality,
        size: config.size,
        count: config.count,
    };
    return {
        id: nanoid(),
        createdAt: Date.now(),
        title: prompt.slice(0, 12) || "未命名",
        prompt,
        time: new Date().toLocaleString("zh-CN", { hour12: false }),
        model,
        config: logConfig,
        references,
        referenceMode,
        competitorReferences,
        productReferences,
        durationMs,
        successCount,
        failCount,
        imageCount: Number(logConfig.count) || successCount,
        size: logConfig.size,
        quality: logConfig.quality,
        status,
        images,
        thumbnails: images.map((image) => image.dataUrl).filter(Boolean),
    };
}
