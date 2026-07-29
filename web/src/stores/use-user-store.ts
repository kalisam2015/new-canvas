import { create } from "zustand";

import type { AuthUser } from "@/services/api/account";

export type LocalUser = AuthUser;

type UserStore = {
    user: LocalUser | null;
    ready: boolean;
    authDialogOpen: boolean;
    accountDialogOpen: boolean;
    rechargeDialogOpen: boolean;
    setUser: (user: LocalUser | null) => void;
    setReady: () => void;
    openAuthDialog: () => void;
    closeAuthDialog: () => void;
    openAccountDialog: () => void;
    closeAccountDialog: () => void;
    openRechargeDialog: () => void;
    closeRechargeDialog: () => void;
    clearSession: () => void;
};

export const useUserStore = create<UserStore>()((set) => ({
    user: null,
    ready: false,
    authDialogOpen: false,
    accountDialogOpen: false,
    rechargeDialogOpen: false,
    setUser: (user) => set({ user }),
    setReady: () => set({ ready: true }),
    openAuthDialog: () => set({ authDialogOpen: true }),
    closeAuthDialog: () => set({ authDialogOpen: false }),
    openAccountDialog: () => set({ accountDialogOpen: true }),
    closeAccountDialog: () => set({ accountDialogOpen: false }),
    openRechargeDialog: () => set({ rechargeDialogOpen: true }),
    closeRechargeDialog: () => set({ rechargeDialogOpen: false }),
    clearSession: () => set({ user: null }),
}));
