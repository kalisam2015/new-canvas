import { create } from "zustand";

import { getPlatformModelOptions, type PlatformModelOption } from "@/services/api/billing";

type PlatformModelStore = {
    items: PlatformModelOption[];
    loading: boolean;
    loaded: boolean;
    load: (force?: boolean) => Promise<void>;
};

export const usePlatformModelStore = create<PlatformModelStore>()((set, get) => ({
    items: [],
    loading: false,
    loaded: false,
    load: async (force = false) => {
        if (get().loading || (!force && get().loaded)) return;
        set({ loading: true });
        try {
            set({ items: await getPlatformModelOptions(), loaded: true });
        } catch {
            set({ items: [], loaded: false });
        } finally {
            set({ loading: false });
        }
    },
}));
