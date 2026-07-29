import { useEffect, useState, type ReactNode } from "react";
import { Result, Spin } from "antd";
import { Navigate, useLocation } from "react-router-dom";

import { getSetupStatus } from "@/services/api/account";

export function SetupGate({ children }: { children: ReactNode }) {
    const location = useLocation();
    const [initialized, setInitialized] = useState<boolean | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => { void getSetupStatus().then(({ initialized }) => setInitialized(initialized)).catch(() => setFailed(true)); }, []);

    if (failed) return <Result status="error" title="无法连接初始化服务" subTitle="请确认 Go 后端已启动并能连接 PostgreSQL。" />;
    if (initialized === null) return <div className="flex h-dvh items-center justify-center"><Spin size="large" /></div>;
    if (!initialized && location.pathname !== "/setup") return <Navigate to="/setup" replace />;
    if (initialized && location.pathname === "/setup") return <Navigate to="/" replace />;
    return <>{children}</>;
}
