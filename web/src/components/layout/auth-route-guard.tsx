import type { ReactNode } from "react";
import { useEffect } from "react";
import { Spin } from "antd";
import { Navigate, useLocation } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";

export function AuthRouteGuard({ children }: { children: ReactNode }) {
    const location = useLocation();
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);

    useEffect(() => {
        if (ready && !user && location.pathname !== "/") openAuthDialog();
    }, [location.pathname, openAuthDialog, ready, user]);

    if (!ready) return <div className="flex h-dvh items-center justify-center"><Spin size="large" /></div>;
    if (!user && location.pathname !== "/") return <Navigate to="/" replace state={{ from: location.pathname }} />;
    return <>{children}</>;
}
