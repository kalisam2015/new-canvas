import { apiRequest } from "./client";

export type SystemPromptTemplate = {
    key: string;
    name: string;
    scope: "image" | "video" | "video-analysis" | "audio" | "text" | string;
    description: string;
    content: string;
    enabled: boolean;
    builtIn: boolean;
    sortOrder: number;
    updatedAt: string;
};

let enabledPromptCache: SystemPromptTemplate[] | null = null;

export async function getSystemPromptTemplates() {
    if (enabledPromptCache) return enabledPromptCache;
    const result = await apiRequest<{ items: SystemPromptTemplate[] }>("/api/system-prompts");
    enabledPromptCache = result.items || [];
    return enabledPromptCache;
}

export async function getSystemPromptContent(key: string) {
    const items = await getSystemPromptTemplates();
    return items.find((item) => item.key === key && item.enabled)?.content.trim() || "";
}

export function clearSystemPromptCache() {
    enabledPromptCache = null;
}

export function getAdminSystemPromptTemplates() {
    return apiRequest<{ items: SystemPromptTemplate[] }>("/api/admin/system-prompts");
}

export function updateAdminSystemPromptTemplate(key: string, input: Partial<Pick<SystemPromptTemplate, "description" | "content" | "enabled">>) {
    clearSystemPromptCache();
    return apiRequest<SystemPromptTemplate>(`/api/admin/system-prompts/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify(input) });
}
