import { create } from "zustand";

export type PromptSourceSchedule = {
    intervalMinutes: number;
    lastFetchedAt: string;
};

const defaultSchedule: PromptSourceSchedule = {
    intervalMinutes: 30,
    lastFetchedAt: "",
};

export const PROMPT_SOURCE_INTERVAL_OPTIONS = [
    { label: "关闭定时", value: 0 },
    { label: "每 30 分钟", value: 30 },
    { label: "每 1 小时", value: 60 },
    { label: "每 6 小时", value: 360 },
    { label: "每 24 小时", value: 1440 },
];

type PromptSourceStore = {
    sourceVisibility: Record<string, boolean>;
    schedule: PromptSourceSchedule;
    isSourceEnabled: (sourceId: string) => boolean;
    setSourceEnabled: (sourceId: string, enabled: boolean) => void;
    updateSchedule: <K extends keyof PromptSourceSchedule>(key: K, value: PromptSourceSchedule[K]) => void;
    applyPreferences: (preferences?: { sourceVisibility?: Record<string, boolean>; schedule?: Partial<PromptSourceSchedule> } | unknown, schedule?: Partial<PromptSourceSchedule>) => void;
    resetPreferences: () => void;
};

export function normalizePromptSourcePreferences(preferences?: { sourceVisibility?: Record<string, boolean>; schedule?: Partial<PromptSourceSchedule> } | unknown, schedule?: Partial<PromptSourceSchedule>) {
    const record = typeof preferences === "object" && preferences !== null && !Array.isArray(preferences) ? preferences as { sourceVisibility?: Record<string, boolean>; schedule?: Partial<PromptSourceSchedule> } : {};
    return { sourceVisibility: record.sourceVisibility || {}, schedule: { ...defaultSchedule, ...(record.schedule || schedule || {}) } };
}

export const usePromptSourceStore = create<PromptSourceStore>()((set, get) => ({
    sourceVisibility: {},
    schedule: defaultSchedule,
    isSourceEnabled: (sourceId) => get().sourceVisibility[sourceId] !== false,
    setSourceEnabled: (sourceId, enabled) => set((state) => ({ sourceVisibility: { ...state.sourceVisibility, [sourceId]: enabled } })),
    updateSchedule: (key, value) => set((state) => ({ schedule: { ...state.schedule, [key]: value } })),
    applyPreferences: (preferences, schedule) => set(normalizePromptSourcePreferences(preferences, schedule)),
    resetPreferences: () => set(normalizePromptSourcePreferences()),
}));
