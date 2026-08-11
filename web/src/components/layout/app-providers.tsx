import type { ReactNode } from "react";
import { useEffect } from "react";
import { ProConfigProvider } from "@ant-design/pro-components";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";

import { ClientRootInit } from "@/components/layout/client-root-init";
import { AuthDialog } from "@/components/layout/auth-dialog";
import { AuthSessionInit } from "@/components/layout/auth-session-init";
import { AccountDialog } from "@/components/layout/account-dialog";
import { AppConfigModal } from "@/components/layout/app-config-modal";
import { RechargeDialog } from "@/components/layout/recharge-dialog";
import { useUserPreferencesSync } from "@/hooks/use-user-preferences-sync";
import { getAntThemeConfig } from "@/lib/app-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { usePlatformModelStore } from "@/stores/use-platform-model-store";

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30_000,
            retry: false,
            refetchOnWindowFocus: false,
        },
    },
});

export function AppProviders({ children }: { children: ReactNode }) {
    const theme = useThemeStore((state) => state.theme);
    const loadPlatformModels = usePlatformModelStore((state) => state.load);
    const dark = theme === "dark";

    useEffect(() => {
        document.documentElement.classList.toggle("dark", dark);
        document.documentElement.style.colorScheme = theme;
    }, [dark, theme]);

    useEffect(() => {
        void loadPlatformModels();
    }, [loadPlatformModels]);

    return (
        <ConfigProvider locale={zhCN} theme={getAntThemeConfig(dark)}>
            <ProConfigProvider dark={dark}>
                <App>
                    <QueryClientProvider client={queryClient}>
                        <AuthSessionInit />
                        <UserPreferencesBootstrap />
                        <ClientRootInit>{children}</ClientRootInit>
                        <AuthDialog />
                        <AccountDialog />
                        <RechargeDialog />
                        <AppConfigModal />
                    </QueryClientProvider>
                </App>
            </ProConfigProvider>
        </ConfigProvider>
    );
}

function UserPreferencesBootstrap() {
    useUserPreferencesSync();
    return null;
}
