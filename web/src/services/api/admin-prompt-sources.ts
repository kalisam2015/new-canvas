import { apiRequest } from "./client";
import type { Prompt, PromptListResponse, PromptSource, PromptSourceRefreshResult, PromptSourceRefreshSummary } from "./prompts";

type PromptSourcesResponse = { items: PromptSource[] };

export type PromptSourceInput = {
    name: string;
    url: string;
    homepage: string;
    enabled: boolean;
    sortOrder?: number;
};

export async function getAdminPromptSources() {
    return (await apiRequest<PromptSourcesResponse>("/api/admin/prompt-sources")).items;
}

export async function createAdminPromptSource(input: PromptSourceInput) {
    return apiRequest<{ id: string }>("/api/admin/prompt-sources", { method: "POST", body: JSON.stringify(input) });
}

export async function updateAdminPromptSource(id: string, input: Partial<PromptSourceInput>) {
    return apiRequest<void>(`/api/admin/prompt-sources/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function deleteAdminPromptSource(id: string) {
    return apiRequest<void>(`/api/admin/prompt-sources/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function refreshAdminPromptSource(id: string) {
    return apiRequest<PromptSourceRefreshResult>(`/api/admin/prompt-sources/${encodeURIComponent(id)}/refresh`, { method: "POST" });
}

export async function refreshAllAdminPromptSources() {
    return apiRequest<PromptSourceRefreshSummary>("/api/admin/prompt-source-refresh", { method: "POST" });
}

export async function getAdminPromptSourcePrompts(sourceId: string): Promise<Prompt[]> {
    const params = new URLSearchParams({ page: "1", pageSize: "100", sourceId });
    return (await apiRequest<PromptListResponse>(`/api/admin/prompt-sources/${encodeURIComponent(sourceId)}/prompts?${params}`)).items;
}
