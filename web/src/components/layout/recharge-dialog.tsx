import { useEffect, useMemo, useState } from "react";
import { App, Button, InputNumber, Modal, Spin, Tag } from "antd";
import { CheckCircle2, CreditCard, ExternalLink, RefreshCw, WalletCards } from "lucide-react";

import { createRechargeOrder, getBillingSummary, getRechargeOrder, getRechargePackages, type RechargeOrder, type RechargePackage } from "@/services/api/billing";
import { useUserStore } from "@/stores/use-user-store";

const fallbackPackages: RechargePackage[] = [
    { id: "preview-20", name: "20", amount: 20, credits: 200 },
    { id: "preview-50", name: "50", amount: 50, credits: 500 },
    { id: "preview-100", name: "100", amount: 100, credits: 1000 },
    { id: "preview-500", name: "500", amount: 500, credits: 5000 },
    { id: "preview-1000", name: "1000", amount: 1000, credits: 10000 },
    { id: "preview-5000", name: "5000", amount: 5000, credits: 50000 },
];

const orderStatusNames: Record<RechargeOrder["status"], string> = { pending: "待支付", paid: "已支付", credited: "已到账", closed: "已关闭", expired: "已过期" };

export function RechargeDialog() {
    const { message } = App.useApp();
    const open = useUserStore((state) => state.rechargeDialogOpen);
    const close = useUserStore((state) => state.closeRechargeDialog);
    const [balance, setBalance] = useState<number>();
    const [configured, setConfigured] = useState(false);
    const [enabled, setEnabled] = useState(false);
    const [packages, setPackages] = useState<RechargePackage[]>(fallbackPackages);
    const [packageId, setPackageId] = useState(fallbackPackages[1].id);
    const [customAmount, setCustomAmount] = useState<number | null>(null);
    const [order, setOrder] = useState<RechargeOrder | null>(null);
    const [loading, setLoading] = useState(false);
    const [creating, setCreating] = useState(false);
    const selected = useMemo(() => packages.find((item) => item.id === packageId), [packageId, packages]);
    const amount = customAmount && customAmount > 0 ? customAmount : selected?.amount || 0;
    const payable = configured && enabled;

    const load = async () => {
        setLoading(true);
        try {
            const [summary, recharge] = await Promise.all([getBillingSummary(), getRechargePackages()]);
            const nextPackages = recharge.items.length ? recharge.items.map((item) => ({ ...item, name: String(item.amount) })) : fallbackPackages;
            setBalance(summary.balance);
            setConfigured(recharge.configured);
            setEnabled(recharge.enabled);
            setPackages(nextPackages);
            setPackageId((current) => current && nextPackages.some((item) => item.id === current) ? current : nextPackages[1]?.id || nextPackages[0]?.id || "");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "充值信息读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open) void load();
        if (!open) setOrder(null);
    }, [open]);

    useEffect(() => {
        if (!open || !order || order.status === "credited") return;
        const timer = window.setInterval(() => void refreshOrder(false), 3000);
        return () => window.clearInterval(timer);
    }, [open, order?.id, order?.status]);

    const refreshOrder = async (showMessage = true) => {
        if (!order) return;
        try {
            const next = await getRechargeOrder(order.id);
            setOrder(next);
            if (next.status === "credited") {
                const summary = await getBillingSummary();
                setBalance(summary.balance);
                message.success("充值已到账");
            } else if (showMessage) {
                message.info(`当前订单状态：${orderStatusNames[next.status]}`);
            }
        } catch (error) {
            if (showMessage) message.error(error instanceof Error ? error.message : "订单状态读取失败");
        }
    };

    const submit = async () => {
        if (!payable) {
            message.warning(!configured ? "支付服务未配置，暂时不能支付" : "在线支付未开启，暂时不能支付");
            return;
        }
        if (!amount) {
            message.warning("请选择或输入充值金额");
            return;
        }
        setCreating(true);
        try {
            const next = await createRechargeOrder(customAmount ? { amount: customAmount } : { packageId });
            setOrder(next);
            window.open(next.payUrl, "_blank", "noopener,noreferrer");
            message.success("充值订单已创建，请在新窗口完成支付");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "充值订单创建失败");
        } finally {
            setCreating(false);
        }
    };

    return (
        <Modal open={open} footer={null} centered destroyOnHidden onCancel={close} width={420} title={null}>
            <Spin spinning={loading}>
                <div className="pb-1 pt-1">
                    <div className="mb-3 flex items-center gap-3">
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white text-stone-950 shadow-[0_10px_28px_rgba(255,255,255,0.12)]">
                            <WalletCards className="size-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                                <h2 className="m-0 text-xl font-semibold tracking-tight">钱包余额充值</h2>
                                <Tag color={payable ? "green" : "default"}>{payable ? "已开放" : "未开放"}</Tag>
                            </div>
                            <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">安全支付 · 充值后自动到账</div>
                        </div>
                    </div>

                    <div className="mb-4 flex items-center justify-between rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.1] to-white/[0.035] px-4 py-3 shadow-inner shadow-white/[0.03]">
                        <div>
                            <div className="text-xs text-stone-400">当前可用余额</div>
                            <div className="mt-1 text-[11px] text-stone-500">用于生成、转写和视频任务</div>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="text-right">
                                <span className="text-2xl font-semibold tabular-nums text-white">{balance ?? "--"}</span>
                                <span className="ml-1 text-xs text-stone-400">点</span>
                            </div>
                            <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={() => void load()} />
                        </div>
                    </div>

                    <div className="mb-2 flex items-center justify-between">
                        <div className="text-sm font-semibold">选择金额（元）</div>
                        <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-xs text-blue-300">1 元 = 10 点</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {packages.map((item) => {
                            const active = !customAmount && item.id === packageId;
                            return (
                                <button key={item.id} type="button" onClick={() => { setCustomAmount(null); setPackageId(item.id); }} className={`h-12 rounded-xl border text-base font-semibold transition ${active ? "border-white bg-white/10 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.7)]" : "border-stone-700 bg-white/5 text-stone-200 hover:border-stone-500 hover:bg-white/10"}`}>
                                    {item.amount}
                                </button>
                            );
                        })}
                    </div>

                    <div className={`mt-2 flex h-11 items-center rounded-xl border px-3 transition ${customAmount ? "border-white bg-white/10" : "border-stone-700 bg-white/5"}`}>
                        <span className="mr-3 text-sm font-medium">自定义</span>
                        <InputNumber bordered={false} controls={false} min={1} max={50000} precision={0} value={customAmount} onChange={(value) => setCustomAmount(typeof value === "number" ? value : null)} placeholder="输入金额" className="min-w-0 flex-1 !text-stone-100" />
                        <span className="text-sm text-stone-500">元</span>
                    </div>

                    <div className="mt-4 rounded-2xl bg-white/5 p-4 ring-1 ring-white/8">
                        <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-stone-400">应付金额</span>
                            <span className="text-2xl font-semibold text-red-400">￥{amount ? amount.toFixed(2) : "0.00"}</span>
                        </div>
                        <Button className="mt-4 !h-12 !rounded-xl" block type="primary" size="large" icon={<CreditCard className="size-4" />} loading={creating} disabled={!payable} onClick={() => void submit()}>
                            {payable ? "去支付" : "支付暂未开放"}
                        </Button>
                    </div>

                    <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-stone-500 dark:text-stone-400">
                        <CheckCircle2 className="size-3.5 text-green-500" /> 正规支付渠道 · 订单回调后自动入账
                    </div>

                    {!payable ? (
                        <div className="mt-3 rounded-xl border border-dashed border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-200">
                            {!configured ? "支付服务未配置：后续填好易支付网关、商户 ID 和密钥后即可开启。" : "在线支付当前未开启：可在系统设置中打开。"}
                        </div>
                    ) : null}

                    {order ? (
                        <div className="mt-3 rounded-xl border border-stone-800 p-3 text-sm">
                            <div className="mb-2 flex items-center justify-between">
                                <span className="font-medium">最近订单</span>
                                <Tag color={order.status === "credited" ? "success" : "processing"}>{orderStatusNames[order.status]}</Tag>
                            </div>
                            <div className="break-all text-xs text-stone-500">订单号：{order.orderNo}</div>
                            <div className="mt-2 flex gap-2">
                                <Button size="small" icon={<ExternalLink className="size-3.5" />} onClick={() => window.open(order.payUrl, "_blank", "noopener,noreferrer")}>继续支付</Button>
                                <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={() => void refreshOrder()}>刷新状态</Button>
                            </div>
                        </div>
                    ) : null}
                </div>
            </Spin>
        </Modal>
    );
}
