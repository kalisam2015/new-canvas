import { create } from "zustand";

import { getPlatformModelOptions, type PlatformModelOption } from "@/services/api/billing";

type PlatformModelStore = {
    items: PlatformModelOption[];
    loading: boolean;
    loaded: boolean;
    load: (force?: boolean) => Promise<void>;
};

let latestRequest = 0;

export const usePlatformModelStore = create<PlatformModelStore>()((set, get) => ({
    items: [],
    loading: false,
    loaded: false,
    load: async (force = false) => {
        if (!force && (get().loading || get().loaded)) return;
        const request = ++latestRequest;
        set({ loading: true });
        try {
            const items = await getPlatformModelOptions();
            if (request === latestRequest) set({ items, loaded: true });
        } catch {
            if (request === latestRequest) set({ items: [], loaded: false });
        } finally {
            if (request === latestRequest) set({ loading: false });
        }
    },
}));
