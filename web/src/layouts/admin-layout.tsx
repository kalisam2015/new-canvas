import { Button, Result, Spin } from "antd";
import { BadgeDollarSign, FileText, History, Library, Network, Settings2, UsersRound } from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";

import { cn } from "@/lib/utils";
import { useUserStore } from "@/stores/use-user-store";

const adminNavItems = [
    { to: "/admin/users", label: "用户管理", description: "账号、角色与额度", icon: UsersRound },
    { to: "/admin/channels", label: "渠道管理", description: "模型渠道与路由", icon: Network },
    { to: "/admin/billing", label: "计费管理", description: "规则与消耗价格", icon: BadgeDollarSign },
    { to: "/admin/prompts", label: "提示词管理", description: "来源与服务器缓存", icon: Library },
    { to: "/admin/system-prompts", label: "内置提示词管理", description: "功能默认模板", icon: FileText },
    { to: "/admin/audit", label: "审计中心", description: "后台操作与记录", icon: History },
    { to: "/admin/settings", label: "系统设置", description: "注册、支付等开关", icon: Settings2 },
];

export default function AdminLayout() {
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);

    if (!ready) return <div className="flex h-full items-center justify-center"><Spin /></div>;
    if (!user) return <Result status="warning" title="请先登录" subTitle="登录后才能确认你的后台访问权限。" extra={<Button type="primary" onClick={openAuthDialog}>登录</Button>} />;
    if (user.role !== "admin") return <Result status="403" title="无权访问" subTitle="该页面仅对管理员开放。" />;

    return (
        <main className="h-full overflow-hidden bg-background text-foreground">
            <div className="flex h-full min-h-0 gap-5 px-5 py-5 lg:px-7 lg:py-7">
                <aside className="hidden w-60 shrink-0 border-r border-border/70 pr-4 md:block">
                    <div className="mb-5 px-2">
                        <div className="text-xs font-medium uppercase tracking-[0.22em] text-stone-400 dark:text-stone-500">Admin</div>
                        <div className="mt-1 text-xl font-semibold">管理系统</div>
                    </div>
                    <nav className="space-y-1">
                        {adminNavItems.map((item) => {
                            const Icon = item.icon;
                            return (
                                <NavLink
                                    key={item.to}
                                    to={item.to}
                                    className={({ isActive }) => cn(
                                        "group flex items-center gap-3 rounded-xl px-3 py-3 text-sm transition",
                                        isActive
                                            ? "bg-stone-900 text-white shadow-sm dark:bg-white dark:text-stone-950"
                                            : "text-stone-600 hover:bg-black/5 hover:text-stone-950 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-white",
                                    )}
                                >
                                    <Icon className="size-4 shrink-0" />
                                    <span className="min-w-0">
                                        <span className="block font-medium leading-5">{item.label}</span>
                                        <span className="block truncate text-xs opacity-60">{item.description}</span>
                                    </span>
                                </NavLink>
                            );
                        })}
                    </nav>
                </aside>
                <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-none bg-transparent">
                    <div className="mb-4 flex gap-2 overflow-x-auto pb-1 md:hidden">
                        {adminNavItems.map((item) => {
                            const Icon = item.icon;
                            return (
                                <NavLink
                                    key={item.to}
                                    to={item.to}
                                    className={({ isActive }) => cn(
                                        "inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-sm transition",
                                        isActive
                                            ? "bg-stone-900 text-white dark:bg-white dark:text-stone-950"
                                            : "text-stone-600 hover:bg-black/5 dark:text-stone-300 dark:hover:bg-white/10",
                                    )}
                                >
                                    <Icon className="size-4" />
                                    {item.label}
                                </NavLink>
                            );
                        })}
                    </div>
                    <Outlet />
                </section>
            </div>
        </main>
    );
}
