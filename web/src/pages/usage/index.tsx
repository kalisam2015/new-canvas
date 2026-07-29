import { Button, Result, Spin } from "antd";
import { ReceiptText } from "lucide-react";

import AdminConsumptionPage from "@/pages/admin/consumption";
import { UserUsageLog } from "@/pages/usage/components/user-usage-log";
import { useUserStore } from "@/stores/use-user-store";

export default function UsagePage() {
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);

    if (!ready) return <div className="flex h-full items-center justify-center"><Spin /></div>;
    if (!user) return <Result status="info" title="请先登录" subTitle="登录后可查看自己的使用日志。" extra={<Button type="primary" onClick={openAuthDialog}>登录</Button>} />;
    if (user.role === "admin") return <AdminConsumptionPage />;

    return <main className="h-full overflow-y-auto bg-background text-foreground"><section className="mx-auto max-w-7xl px-6 py-8"><div className="mb-6"><div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><ReceiptText className="size-4" />账户</div><h1 className="text-2xl font-semibold">使用日志</h1><p className="mt-2 text-sm text-stone-500 dark:text-stone-400">按时间查看本人账户的充值、管理员调额、生成预扣和退款。</p></div><UserUsageLog /></section></main>;
}
