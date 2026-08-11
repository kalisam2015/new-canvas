import { useMemo } from "react";
import { create } from "zustand";
import { nanoid } from "nanoid";
import { usePlatformModelStore } from "@/stores/use-platform-model-store";

export type ApiCallFormat = "openai" | "gemini" | "seedance" | "ark";
export type AudioCallMode = "openai" | "volcengine-v3";
export type ModelCapability = "image" | "video" | "text" | "audio" | "video-analysis";
export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh";

export type ChannelModel = {
    name: string;
    capability: ModelCapability;
    script?: string;
    videoAnalysisScript?: string;
    audioMode?: AudioCallMode;
};

export type ModelChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    models: ChannelModel[];
};

export type AiConfig = {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    model: string;
    imageModel: string;
    videoModel: string;
    videoAnalysisModel: string;
    textModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    systemPrompt: string;
    reasoningEffort: ReasoningEffort;
    models: string[];
    quality: string;
    size: string;
    background: string;
    count: string;
    canvasImageCount: string;
};

export type WebdavSyncConfig = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};
export type ConfigTabKey = "preferences" | "prompt-sources" | "webdav";

const CHANNEL_MODEL_SEPARATOR = "::";
const OPENAI_BASE_URL = "https://api.openai.com";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";

export const defaultConfig: AiConfig = {
    channelMode: "local",
    baseUrl: OPENAI_BASE_URL,
    apiKey: "",
    apiFormat: "openai",
    channels: [
        {
            id: "default",
            name: "默认渠道",
            baseUrl: OPENAI_BASE_URL,
            apiKey: "",
            apiFormat: "openai",
            models: [
                { name: "gpt-image-2", capability: "image" },
                { name: "grok-imagine-video", capability: "video" },
                { name: "gpt-5.5", capability: "text" },
                { name: "gpt-4o-mini-tts", capability: "audio" },
            ],
        },
    ],
    model: "default::gpt-image-2",
    imageModel: "default::gpt-image-2",
    videoModel: "default::grok-imagine-video",
    videoAnalysisModel: "",
    textModel: "default::gpt-5.5",
    audioModel: "default::gpt-4o-mini-tts",
    audioVoice: "alloy",
    audioFormat: "mp3",
    audioSpeed: "1",
    audioInstructions: "",
    videoSeconds: "6",
    vquality: "720",
    videoGenerateAudio: "true",
    videoWatermark: "false",
    systemPrompt: "",
    reasoningEffort: "auto",
    models: ["default::gpt-image-2", "default::grok-imagine-video", "default::gpt-5.5", "default::gpt-4o-mini-tts"],
    quality: "auto",
    size: "1:1",
    background: "",
    count: "1",
    canvasImageCount: "3",
};

export const defaultWebdavSyncConfig: WebdavSyncConfig = {
    url: "",
    username: "",
    password: "",
    directory: "infinite-canvas",
    lastSyncedAt: "",
};

function configWithoutSecrets(config: AiConfig): AiConfig {
    return { ...config, apiKey: "", channels: Array.isArray(config.channels) ? config.channels.map((channel) => ({ ...channel, apiKey: "" })) : [] };
}

type ConfigStore = {
    config: AiConfig;
    webdav: WebdavSyncConfig;
    isConfigOpen: boolean;
    configTab: ConfigTabKey;
    shouldPromptContinue: boolean;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    applyPreferences: (config?: Partial<AiConfig>, webdav?: Partial<WebdavSyncConfig>) => void;
    resetPreferences: () => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: ConfigTabKey) => void;
    setConfigDialogOpen: (isOpen: boolean) => void;
    clearPromptContinue: () => void;
};

const VIDEO_KEYWORDS = ["seedance", "video", "sora", "veo", "kling", "wan", "hailuo"];
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney"];

/** Best-effort default capability for a freshly fetched model name; user can override in the channel editor. */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    return "text";
}

function findChannelModel(config: AiConfig, value: string): { channel: ModelChannel; model: ChannelModel } | null {
    const decoded = decodeChannelModel(value);
    const name = decoded?.model || value;
    const channel = decoded ? config.channels.find((item) => item.id === decoded.channelId) : config.channels.find((item) => item.models.some((model) => model.name === name));
    const model = channel?.models.find((item) => item.name === name);
    return channel && model ? { channel, model } : null;
}

function channelModelMatchesCapability(model: ChannelModel, capability?: ModelCapability) {
    if (!capability) return true;
    if (capability === "video-analysis") return model.capability === "video-analysis" || Boolean(model.videoAnalysisScript);
    return model.capability === capability;
}

export function modelCapabilityOf(config: AiConfig, value: string): ModelCapability | undefined {
    return findChannelModel(config, value)?.model.capability;
}

export function modelMatchesCapability(config: AiConfig, value: string, capability?: ModelCapability) {
    if (!capability) return true;
    const model = findChannelModel(config, value)?.model;
    if (!model) return false;
    return channelModelMatchesCapability(model, capability);
}

export function resolveModelForCapability(config: AiConfig, currentModel: string | undefined, capability: ModelCapability) {
    const defaultModel = capability === "image" ? config.imageModel : capability === "video" ? config.videoModel : capability === "video-analysis" ? config.videoAnalysisModel : capability === "audio" ? config.audioModel : config.textModel;
    const fallbackModel = capability === "image" ? defaultConfig.imageModel : capability === "video" ? defaultConfig.videoModel : capability === "video-analysis" ? defaultConfig.videoAnalysisModel : capability === "audio" ? defaultConfig.audioModel : defaultConfig.textModel;
    if (config.channelMode === "remote") {
        const models = usePlatformModelStore
            .getState()
            .items.filter((item) => item.capabilities.includes(capability));
        const current = modelOptionName(currentModel || "");
        if (current && models.some((item) => item.name === current)) return current;
        const preferred = modelOptionName(defaultModel || "");
        return models.find((item) => item.name === preferred)?.name || models[0]?.name || fallbackModel;
    }
    if (currentModel && modelMatchesCapability(config, currentModel, capability)) return currentModel;
    if (defaultModel && modelMatchesCapability(config, defaultModel, capability)) return defaultModel;
    return fallbackModel;
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    if (!capability) return config.models;
    return config.channels.flatMap((channel) => channel.models.filter((model) => capability === "video-analysis" ? model.capability === "video-analysis" || Boolean(model.videoAnalysisScript) : model.capability === capability).map((model) => encodeChannelModel(channel.id, model.name)));
}

/** The user script (if any) attached to a model; empty string means use the system default call. */
export function resolveModelScript(config: AiConfig, value: string) {
    if (config.channelMode === "remote") return "";
    return findChannelModel(config, value)?.model.script?.trim() || "";
}

export function resolveAudioCallMode(config: AiConfig, value: string): AudioCallMode {
    return findChannelModel(config, value)?.model.audioMode === "volcengine-v3" ? "volcengine-v3" : "openai";
}

export function resolveVideoAnalysisScript(config: AiConfig, value: string) {
    const model = findChannelModel(config, value)?.model;
    return model?.videoAnalysisScript?.trim() || (model?.capability === "video-analysis" ? model.script?.trim() || "" : "");
}

function isAiConfigReady(config: AiConfig, model: string) {
    if (config.channelMode === "remote") return Boolean(model.trim());
    const channel = resolveModelChannel(config, model);
    return Boolean(model.trim() && channel.baseUrl.trim() && channel.apiKey.trim());
}

export function normalizeConfigPreferences(config?: Partial<AiConfig>, webdav?: Partial<WebdavSyncConfig>): { config: AiConfig; webdav: WebdavSyncConfig } {
    const baseConfig = configWithoutSecrets({ ...defaultConfig, ...(config || {}) } as AiConfig);
    if (!Array.isArray((config || {}).channels)) baseConfig.channels = [];
    const channels = normalizeChannels(baseConfig);
    return {
        config: {
            ...baseConfig,
            channelMode: "local" as const,
            apiFormat: normalizeApiFormat(baseConfig.apiFormat),
            channels,
            models: modelOptionsFromChannels(channels),
            imageModel: normalizePreferenceModelValue(baseConfig.imageModel || baseConfig.model, channels, "image"),
            videoModel: normalizePreferenceModelValue(baseConfig.videoModel, channels, "video"),
            videoAnalysisModel: normalizePreferenceModelValue(baseConfig.videoAnalysisModel, channels, "video-analysis"),
            textModel: normalizePreferenceModelValue(baseConfig.textModel || baseConfig.model, channels, "text"),
            audioModel: normalizePreferenceModelValue(baseConfig.audioModel || defaultConfig.audioModel, channels, "audio") || normalizePreferenceModelValue(defaultConfig.audioModel, channels, "audio"),
            audioVoice: baseConfig.audioVoice || defaultConfig.audioVoice,
            audioFormat: baseConfig.audioFormat || defaultConfig.audioFormat,
            audioSpeed: baseConfig.audioSpeed || defaultConfig.audioSpeed,
            audioInstructions: baseConfig.audioInstructions || "",
            reasoningEffort: baseConfig.reasoningEffort || "auto",
            videoSeconds: baseConfig.videoSeconds || "6",
            vquality: baseConfig.vquality || "720",
            videoGenerateAudio: baseConfig.videoGenerateAudio || "true",
            videoWatermark: baseConfig.videoWatermark || "false",
            canvasImageCount: baseConfig.canvasImageCount || "3",
        },
        webdav: { ...defaultWebdavSyncConfig, ...(webdav || {}) },
    };
}

function normalizePreferenceModelValue(value: string | undefined, channels: ModelChannel[], capability?: ModelCapability) {
    const model = (value || "").trim();
    if (!model) return "";
    return normalizeModelOptionValue(model, channels, capability) || modelOptionName(model);
}

export const useConfigStore = create<ConfigStore>()((set) => ({
    ...normalizeConfigPreferences(),
    isConfigOpen: false,
    configTab: "preferences",
    shouldPromptContinue: false,
    updateConfig: (key, value) =>
        set((state) => ({
            config: {
                ...state.config,
                [key]: value,
            },
        })),
    updateWebdavConfig: (key, value) =>
        set((state) => ({
            webdav: {
                ...state.webdav,
                [key]: value,
            },
        })),
    applyPreferences: (config, webdav) => set(normalizeConfigPreferences(config, webdav)),
    resetPreferences: () => set(normalizeConfigPreferences()),
    isAiConfigReady: (config, model) => isAiConfigReady(config, model),
    openConfigDialog: (shouldPromptContinue = false, configTab = "preferences") => set({ isConfigOpen: true, shouldPromptContinue, configTab }),
    setConfigDialogOpen: (isConfigOpen) => set({ isConfigOpen }),
    clearPromptContinue: () => set({ shouldPromptContinue: false }),
}));

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => ({ ...config, channelMode: "remote" as const }), [config]);
}

/** Normalize a mixed list of raw model names or model objects into deduped ChannelModel entries. */
export function normalizeChannelModels(models: Array<string | ChannelModel> | undefined): ChannelModel[] {
    const seen = new Set<string>();
    const result: ChannelModel[] = [];
    for (const item of models || []) {
        const name = (typeof item === "string" ? item : item?.name || "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const capability = typeof item === "string" ? guessCapability(name) : item.capability || guessCapability(name);
        const script = typeof item === "string" ? undefined : item.script?.trim() || undefined;
        const videoAnalysisScript = typeof item === "string" ? undefined : item.videoAnalysisScript?.trim() || undefined;
        const audioMode = typeof item === "string" || item.audioMode !== "volcengine-v3" ? undefined : item.audioMode;
        result.push({ name, capability, script, videoAnalysisScript, audioMode });
    }
    return result;
}

export function createModelChannel(channel?: Partial<ModelChannel>): ModelChannel {
    const apiFormat = normalizeApiFormat(channel?.apiFormat);
    return {
        id: channel?.id?.trim() || nanoid(),
        name: channel?.name?.trim() || "新渠道",
        baseUrl: channel?.baseUrl?.trim() || defaultBaseUrlForApiFormat(apiFormat),
        apiKey: channel?.apiKey || "",
        apiFormat,
        models: normalizeChannelModels(channel?.models),
    };
}

export function encodeChannelModel(channelId: string, model: string) {
    return `${channelId}${CHANNEL_MODEL_SEPARATOR}${model.trim()}`;
}

export function isChannelModelValue(value: string) {
    return value.includes(CHANNEL_MODEL_SEPARATOR);
}

export function decodeChannelModel(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index < 0) return null;
    return { channelId: value.slice(0, index), model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length) };
}

export function modelOptionName(value: string) {
    return decodeChannelModel(value)?.model || value;
}

export function modelOptionLabel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    if (!decoded) return value;
    const channel = config.channels.find((item) => item.id === decoded.channelId);
    return channel ? `${decoded.model}（${channel.name}）` : decoded.model;
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueModelOptions(channels.flatMap((channel) => channel.models.map((model) => encodeChannelModel(channel.id, model.name))));
}

export function normalizeModelOptionValue(value: string | undefined, channels: ModelChannel[], capability?: ModelCapability) {
    const model = (value || "").trim();
    if (!model) return "";
    const decoded = decodeChannelModel(model);
    if (decoded) {
        const channel = channels.find((item) => item.id === decoded.channelId);
        const entry = channel?.models.find((item) => item.name === decoded.model);
        return channel && entry ? model : "";
    }
    const channel = channels.find((item) => item.models.some((entry) => entry.name === model && (capability ? channelModelMatchesCapability(entry, capability) : true)));
    if (channel) return encodeChannelModel(channel.id, model);
    const anyChannel = channels.find((item) => item.models.some((entry) => entry.name === model));
    if (anyChannel) return encodeChannelModel(anyChannel.id, model);
    return "";
}

export function resolveModelChannel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    const model = decoded?.model || value;
    const matched = decoded ? config.channels.find((channel) => channel.id === decoded.channelId) : config.channels.find((channel) => channel.models.some((item) => item.name === model));
    return (
        matched ||
        config.channels[0] ||
        createModelChannel({ id: "default", name: "默认渠道", baseUrl: config.baseUrl, apiKey: config.apiKey, apiFormat: config.apiFormat, models: config.models.map(modelOptionName).map((name) => ({ name, capability: guessCapability(name) })) })
    );
}

export function resolveModelRequestConfig(config: AiConfig, value: string) {
    const model = modelOptionName(value || config.model);
    const platformModel = usePlatformModelStore.getState().items.find((item) => item.name === model);
    if (config.channelMode === "remote") {
        return { ...config, model, baseUrl: "", apiKey: "", apiFormat: platformModel?.protocol || "openai" };
    }
    const channel = resolveModelChannel(config, value);
    return {
        ...config,
        model,
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    };
}

function normalizeChannels(config: AiConfig) {
    const persistedChannels = Array.isArray(config.channels) ? config.channels : [];
    const channels = persistedChannels.map((channel, index) =>
        createModelChannel({
            ...channel,
            id: channel.id || (index === 0 ? "default" : `channel-${index + 1}`),
            name: channel.name || (index === 0 ? "默认渠道" : `渠道 ${index + 1}`),
            models: normalizeChannelModels(channel.models),
        }),
    );
    if (!channels.length) {
        channels.push(
            createModelChannel({
                id: "default",
                name: "默认渠道",
                baseUrl: config.baseUrl || defaultConfig.baseUrl,
                apiKey: config.apiKey || "",
                apiFormat: config.apiFormat || defaultConfig.apiFormat,
                models: normalizeChannelModels([config.model, config.imageModel, config.videoModel, config.videoAnalysisModel, config.textModel, config.audioModel].map(modelOptionName)),
            }),
        );
    }
    return channels;
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
	if (apiFormat === "seedance" || apiFormat === "ark") return "https://ark.cn-beijing.volces.com/api/v3";
	return apiFormat === "gemini" ? GEMINI_BASE_URL : OPENAI_BASE_URL;
}

function normalizeApiFormat(apiFormat: unknown): ApiCallFormat {
	return apiFormat === "gemini" || apiFormat === "seedance" || apiFormat === "ark" ? apiFormat : "openai";
}

function uniqueModelOptions(models: string[]) {
    return Array.from(new Set((models || []).map((model) => model.trim()).filter(Boolean)));
}

export function buildApiUrl(baseUrl: string, path: string, apiFormat: ApiCallFormat = "openai") {
    let normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    normalizedBaseUrl = normalizeArkPlanBaseUrl(normalizedBaseUrl);
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
	const currentVersionPath = ["/api/v3", "/v1beta", "/v1"].find((value) => lowerBaseUrl.endsWith(value));
    const baseRoot = currentVersionPath ? normalizedBaseUrl.slice(0, -currentVersionPath.length) : normalizedBaseUrl;
	const versionPath = apiFormat === "seedance" || apiFormat === "ark" ? "/api/v3" : apiFormat === "gemini" ? "/v1beta" : "/v1";
    const apiBaseUrl = `${baseRoot}${versionPath}`;
    return `${apiBaseUrl}${path}`;
}

function normalizeArkPlanBaseUrl(baseUrl: string) {
    try {
        const url = new URL(baseUrl);
        const path = url.pathname.replace(/\/+$/, "");
        const lowerPath = path.toLowerCase();
        const arkPlanIndex = lowerPath.indexOf("/api/plan/v3");
        if (arkPlanIndex < 0) return baseUrl;
        const end = arkPlanIndex + "/api/plan/v3".length;
        if (lowerPath.length !== end && lowerPath[end] !== "/") return baseUrl;
        url.pathname = path.slice(0, end);
        url.search = "";
        url.hash = "";
        return url.toString().replace(/\/+$/, "");
    } catch {
        return baseUrl;
    }
}
