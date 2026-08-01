import type { CSSProperties } from "react";
import { BadgeDollarSign, BookOpen, CircleDollarSign, History, Keyboard, LogOut, Network, Puzzle, ReceiptText, SlidersHorizontal, UserRound, UsersRound } from "lucide-react";
import { App, Avatar, Button, Dropdown } from "antd";
import { useNavigate } from "react-router-dom";

import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { GitHubLink } from "@/components/layout/github-link";
import { VersionReleaseModal } from "@/components/layout/version-release-modal";
import { DOCS_URL } from "@/constant/env";
import { cn } from "@/lib/utils";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { logout } from "@/services/api/account";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

type UserStatusActionsProps = {
    showConfig?: boolean;
    variant?: "default" | "canvas";
    onOpenShortcuts?: () => void;
    onOpenPlugins?: () => void;
};

export function UserStatusActions({ showConfig = true, variant = "default", onOpenShortcuts, onOpenPlugins }: UserStatusActionsProps) {
    const navigate = useNavigate();
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const canvasTheme = canvasThemes[theme];
    const { message } = App.useApp();
    const user = useUserStore((state) => state.user);
    const ready = useUserStore((state) => state.ready);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);
    const openAccountDialog = useUserStore((state) => state.openAccountDialog);
    const openRechargeDialog = useUserStore((state) => state.openRechargeDialog);
    const clearSession = useUserStore((state) => state.clearSession);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const naturalIconClass = "inline-flex size-7 shrink-0 items-center justify-center text-stone-600 transition hover:text-stone-950 dark:text-stone-300 dark:hover:text-white [&_svg]:size-4";
    const iconStyle: CSSProperties | undefined = variant === "canvas" ? { color: canvasTheme.node.text } : undefined;
    const versionStyle = iconStyle;
    const gitHubClassName = "size-7 text-base";
    const gitHubStyle = iconStyle;

    const signOut = async () => {
        try {
            await logout();
            clearSession();
            message.success("已退出登录");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "退出登录失败");
        }
    };

    return (
        <div className="inline-flex shrink-0 items-center gap-1">
            {onOpenPlugins ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={onOpenPlugins} aria-label="节点插件" title="节点插件">
                    <Puzzle className="size-4" />
                </button>
            ) : null}
            {showConfig ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={() => openConfigDialog(false, "preferences")} aria-label="配置与用户偏好" title="配置与用户偏好">
                    <SlidersHorizontal className="size-4" />
                </button>
            ) : null}
            <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" className={naturalIconClass} style={iconStyle} aria-label="文档" title="文档">
                <BookOpen className="size-4" />
            </a>
            <AnimatedThemeToggler theme={theme} onThemeChange={setTheme} className={naturalIconClass} style={iconStyle} aria-label={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} title={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} />
            <VersionReleaseModal style={versionStyle} />
            <GitHubLink className={cn("bg-transparent hover:bg-transparent dark:hover:bg-transparent", gitHubClassName)} style={gitHubStyle} />
            {ready ? user ? (
                <Dropdown
                    menu={{ items: [{ key: "profile", icon: <UserRound className="size-4" />, label: "个人中心", onClick: openAccountDialog }, { key: "usage", icon: <ReceiptText className="size-4" />, label: "使用日志", onClick: () => navigate("/usage") }, { key: "recharge", icon: <CircleDollarSign className="size-4" />, label: "额度充值", onClick: openRechargeDialog }, ...(user.role === "admin" ? [{ key: "users", icon: <UsersRound className="size-4" />, label: "用户管理", onClick: () => navigate("/admin/users") }, { key: "channels", icon: <Network className="size-4" />, label: "渠道管理", onClick: () => navigate("/admin/channels") }, { key: "billing", icon: <BadgeDollarSign className="size-4" />, label: "计费管理", onClick: () => navigate("/admin/billing") }, { key: "audit", icon: <History className="size-4" />, label: "审计中心", onClick: () => navigate("/admin/audit") }] : []), { type: "divider" }, { key: "logout", icon: <LogOut className="size-4" />, label: "退出登录", onClick: () => void signOut() }] }}
                    trigger={["click"]}
                >
                    <button type="button" className={naturalIconClass} style={iconStyle} aria-label="账户菜单" title={user.displayName}>
                        <Avatar size={26} src={user.avatarUrl || undefined} icon={<UserRound className="size-4" />} className="bg-stone-200 text-stone-700 dark:bg-stone-700 dark:text-stone-100" />
                    </button>
                </Dropdown>
            ) : <Button type="text" size="small" className="!px-2" onClick={openAuthDialog}>登录</Button> : null}
            {onOpenShortcuts ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={onOpenShortcuts} aria-label="快捷键" title="快捷键">
                    <Keyboard className="size-4" />
                </button>
            ) : null}
        </div>
    );
}
