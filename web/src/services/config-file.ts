import { saveAs } from "file-saver";

import { useConfigStore, type AiConfig, type WebdavSyncConfig } from "@/stores/use-config-store";
import { usePromptSourceStore, type PromptSourceSchedule } from "@/stores/use-prompt-source-store";

type AppConfigFile = {
    app: "infinite-canvas";
    version: 1;
    exportedAt: string;
    config: AiConfig;
    webdav: WebdavSyncConfig;
    promptSources: {
        sourceVisibility: Record<string, boolean>;
        schedule: PromptSourceSchedule;
    };
};

export function exportAppConfig() {
    const { config, webdav } = useConfigStore.getState();
    const { sourceVisibility, schedule } = usePromptSourceStore.getState();
    const safeConfig = { ...config, apiKey: "", channels: config.channels.map((channel) => ({ ...channel, apiKey: "" })) };
    const data: AppConfigFile = { app: "infinite-canvas", version: 1, exportedAt: new Date().toISOString(), config: safeConfig, webdav, promptSources: { sourceVisibility, schedule } };
    saveAs(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }), "infinite-canvas-config.json");
}

export async function importAppConfig(file: File) {
    let data: AppConfigFile;
    try {
        data = JSON.parse(await file.text()) as AppConfigFile;
    } catch {
        throw new Error("配置文件格式不正确");
    }
    if (data.app !== "infinite-canvas" || data.version !== 1 || !data.config || !data.webdav || !data.promptSources) throw new Error("配置文件格式不正确");
    const channels = Array.isArray(data.config.channels) ? data.config.channels.map((channel) => ({ ...channel, apiKey: "" })) : [];
    useConfigStore.setState({ config: { ...data.config, apiKey: "", channels }, webdav: data.webdav });
    usePromptSourceStore.setState({ sourceVisibility: data.promptSources.sourceVisibility || {}, schedule: data.promptSources.schedule });
}
