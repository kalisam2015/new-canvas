import { apiRequest } from "./client";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";

export type Prompt = {
    id: string;
    title: string;
    prompt: string;
    preview?: string;
    description: string;
    coverUrl: string;
    referenceImageUrls: string[];
    tags: string[];
    sourceUrl: string;
    sourceId: string;
    category: string;
    githubUrl: string;
    createdAt?: string;
    updatedAt?: string;
};

export const ALL_PROMPTS_OPTION = "全部";

export type PromptListResponse = {
    items: Prompt[];
    tags: string[];
    categories: string[];
    total: number;
};

export type PromptSource = {
    id: string;
    name: string;
    url: string;
    homepage: string;
    enabled: boolean;
    visibleToUsers: boolean;
    builtIn: boolean;
    sortOrder: number;
    itemCount: number;
    lastSuccessAt: string | null;
    lastError: string;
    createdAt: string;
    updatedAt: string;
};

export type PromptSourceStatus = {
    sourceId: string;
    count: number;
    lastSuccessAt: string;
    lastError: string;
};

export type PromptSourceRefreshResult = PromptSourceStatus & {
    sourceName: string;
    success: boolean;
};

export type PromptSourceRefreshSummary = {
    results: PromptSourceRefreshResult[];
    total: number;
    successCount: number;
    failureCount: number;
};

type PromptSourcesResponse = { items: PromptSource[] };

function promptQuery(options: { keyword?: string; tag?: string[]; category?: string; page?: number; pageSize?: number; sourceId?: string; hiddenSourceIds?: string[] } = {}) {
    const params = new URLSearchParams();
    if (options.keyword) params.set("keyword", options.keyword);
    if (options.category) params.set("category", options.category);
    if (options.page) params.set("page", String(options.page));
    if (options.pageSize) params.set("pageSize", String(options.pageSize));
    if (options.sourceId) params.set("sourceId", options.sourceId);
    for (const tag of options.tag || []) params.append("tag", tag);
    for (const sourceId of options.hiddenSourceIds || []) params.append("hiddenSourceId", sourceId);
    return params.toString();
}

export async function fetchPrompts(options: { keyword?: string; tag?: string[]; category?: string; page?: number; pageSize?: number } = {}) {
    const hiddenSourceIds = hiddenPromptSourceIds();
    const query = promptQuery({ ...options, hiddenSourceIds });
    return apiRequest<PromptListResponse>(`/api/prompts${query ? `?${query}` : ""}`);
}

export async function fetchSourcePrompts(sourceId: string): Promise<Prompt[]> {
    if (!usePromptSourceStore.getState().isSourceEnabled(sourceId)) return [];
    const query = promptQuery({ sourceId, page: 1, pageSize: 100 });
    return (await apiRequest<PromptListResponse>(`/api/prompts?${query}`)).items;
}

export async function fetchPromptSources() {
    return (await apiRequest<PromptSourcesResponse>("/api/prompt-sources")).items;
}

export async function fetchPromptSourceStatuses(): Promise<Record<string, PromptSourceStatus>> {
    const sources = await fetchPromptSources();
    return Object.fromEntries(sources.map((source) => [source.id, { sourceId: source.id, count: source.itemCount, lastSuccessAt: source.lastSuccessAt || "", lastError: source.lastError || "" }]));
}

export async function refreshSource(_sourceId?: string): Promise<PromptSourceRefreshResult> {
    throw new Error("提示词来源由管理员在管理系统中更新");
}

export async function refreshAllSources(): Promise<PromptSourceRefreshSummary> {
    throw new Error("提示词来源由管理员在管理系统中更新");
}

export async function refreshDueSources(_maxAgeMs?: number): Promise<PromptSourceRefreshSummary> {
    return { results: [], total: 0, successCount: 0, failureCount: 0 };
}

export function formatPromptDate(value?: string) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function hiddenPromptSourceIds() {
    const { sourceVisibility } = usePromptSourceStore.getState();
    return Object.entries(sourceVisibility).filter(([, enabled]) => enabled === false).map(([sourceId]) => sourceId);
}
