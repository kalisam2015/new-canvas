import { Button, Result, Spin } from "antd";
import { Outlet } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";

export default function AdminLayout() {
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);

    if (!ready) return <div className="flex h-full items-center justify-center"><Spin /></div>;
    if (!user) return <Result status="warning" title="请先登录" subTitle="登录后才能确认你的后台访问权限。" extra={<Button type="primary" onClick={openAuthDialog}>登录</Button>} />;
    if (user.role !== "admin") return <Result status="403" title="无权访问" subTitle="该页面仅对管理员开放。" />;
    return <Outlet />;
}
