import { useEffect, useState } from "react";
import { App, Button, Modal } from "antd";

import { getBillingSummary } from "@/services/api/billing";
import { useUserStore } from "@/stores/use-user-store";

export function RechargeDialog() {
    const { message } = App.useApp();
    const open = useUserStore((state) => state.rechargeDialogOpen);
    const close = useUserStore((state) => state.closeRechargeDialog);
    const [balance, setBalance] = useState<number>();
    const [loading, setLoading] = useState(false);

    const load = async () => {
        setLoading(true);
        try {
            const summary = await getBillingSummary();
            setBalance(summary.balance);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "充值信息读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open) void load();
    }, [open]);

    return (
        <Modal open={open} footer={null} centered destroyOnHidden onCancel={close} width={460} title="额度充值">
            <div className="mb-5 flex items-end justify-between rounded-xl bg-stone-50 px-4 py-3 dark:bg-stone-900">
                <div>
                    <div className="text-xs text-stone-500 dark:text-stone-400">当前可用额度</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">
                        {balance ?? "--"} <span className="text-sm font-normal text-stone-500">点</span>
                    </div>
                </div>
                <span className="text-xs text-stone-500 dark:text-stone-400">人工调额到账</span>
            </div>
            <p className="mb-2 text-sm leading-6 text-stone-700 dark:text-stone-200">线下付款后请联系管理员。管理员核对收款后，会在用户管理中直接调整你的账户额度。</p>
            <p className="mb-6 text-sm leading-6 text-stone-500 dark:text-stone-400">暂不提供充值申请与人工审核。微信、支付宝接入后将由支付平台回调自动到账。</p>
            <Button block onClick={close} loading={loading}>我知道了</Button>
        </Modal>
    );
}
