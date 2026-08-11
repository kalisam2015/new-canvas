import { apiRequest } from "./client";
import type { AiConfig, WebdavSyncConfig } from "@/stores/use-config-store";
import type { PromptSourceSchedule } from "@/stores/use-prompt-source-store";

export type UserPreferences = {
    config: AiConfig;
    webdav: WebdavSyncConfig;
    promptSources: {
        sourceVisibility: Record<string, boolean>;
        schedule: PromptSourceSchedule;
    };
};

type PreferencesResponse = { preferences: UserPreferences };

export async function getUserPreferences() {
    return (await apiRequest<PreferencesResponse>("/api/auth/preferences")).preferences;
}

export function saveUserPreferences(preferences: Partial<UserPreferences>) {
    return apiRequest<void>("/api/auth/preferences", { method: "PATCH", body: JSON.stringify({ preferences }) });
}
