import { useEffect, useState } from "react";
import { App, Button, Card, Switch, Tag } from "antd";
import { CreditCard, RefreshCw, Settings2, ShieldCheck } from "lucide-react";

import { getAdminSystemSettings, updateAdminSystemSettings, type AdminSystemSettings } from "@/services/api/system-settings";

export default function AdminSettingsPage() {
    const { message, modal } = App.useApp();
    const [settings, setSettings] = useState<AdminSystemSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        setLoading(true);
        try {
            setSettings(await getAdminSystemSettings());
        } catch (error) {
            message.error(error instanceof Error ? error.message : "系统设置读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);

    const saveSetting = (key: "emailVerificationRequired" | "onlinePaymentEnabled", checked: boolean) => {
        if (!settings) return;
        if (key === "emailVerificationRequired" && checked && !settings.smtpConfigured) {
            message.error("邮箱服务未配置，不能开启注册邮箱验证");
            return;
        }
        if (key === "onlinePaymentEnabled" && checked && !settings.paymentConfigured) {
            message.error("支付服务未配置，不能开启在线支付");
            return;
        }
        const isEmail = key === "emailVerificationRequired";
        modal.confirm({
            title: checked ? `开启${isEmail ? "注册邮箱验证" : "在线支付"}？` : `关闭${isEmail ? "注册邮箱验证" : "在线支付"}？`,
            content: checked
                ? isEmail ? "开启后，新用户注册必须先通过邮箱验证码。" : "开启后，用户可以在额度充值中创建在线支付订单。"
                : isEmail ? "关闭后，新用户注册不再需要邮箱验证码。" : "关闭后，用户不能创建新的在线支付订单，已到账余额不受影响。",
            okText: "确认",
            cancelText: "取消",
            onOk: async () => {
                setSaving(true);
                try {
                    setSettings(await updateAdminSystemSettings({ [key]: checked }));
                    message.success("系统设置已保存");
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "系统设置保存失败");
                } finally {
                    setSaving(false);
                }
            },
        });
    };

    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-5xl">
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><Settings2 className="size-4" /> 管理后台</div>
                        <h1 className="text-2xl font-semibold">系统设置</h1>
                        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">集中控制影响全站行为的开关。敏感密钥仍放在服务器 .env，不在页面展示。</p>
                    </div>
                    <Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void load()}>刷新</Button>
                </div>

                <div className="space-y-4">
                    <Card loading={loading} bordered={false}>
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <ShieldCheck className="size-5 text-stone-600 dark:text-stone-300" />
                                    <div className="text-base font-semibold">注册邮箱验证</div>
                                    {settings?.emailVerificationRequired ? <Tag color="green">已开启</Tag> : <Tag>已关闭</Tag>}
                                    {settings?.smtpConfigured ? <Tag color="blue">邮箱服务已配置</Tag> : <Tag color="orange">邮箱服务未配置</Tag>}
                                </div>
                                <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-500 dark:text-stone-400">
                                    开启后，新用户注册必须先获取邮箱验证码并通过后端校验。开启前需要在服务器 .env 配置 SMTP，否则验证码无法发送。
                                </p>
                            </div>
                            <Switch checked={Boolean(settings?.emailVerificationRequired)} loading={saving} disabled={!settings || loading} onChange={(checked) => saveSetting("emailVerificationRequired", checked)} />
                        </div>
                    </Card>

                    <Card loading={loading} bordered={false}>
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <CreditCard className="size-5 text-stone-600 dark:text-stone-300" />
                                    <div className="text-base font-semibold">在线支付</div>
                                    {settings?.onlinePaymentEnabled ? <Tag color="green">已开启</Tag> : <Tag>已关闭</Tag>}
                                    {settings?.paymentConfigured ? <Tag color="blue">易支付已配置</Tag> : <Tag color="orange">易支付未配置</Tag>}
                                </div>
                                <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-500 dark:text-stone-400">
                                    开启后，用户可以通过“额度充值”创建易支付订单并在支付成功回调后自动到账。支付服务器没准备好时保持关闭即可。
                                </p>
                            </div>
                            <Switch checked={Boolean(settings?.onlinePaymentEnabled)} loading={saving} disabled={!settings || loading} onChange={(checked) => saveSetting("onlinePaymentEnabled", checked)} />
                        </div>
                    </Card>
                </div>
            </div>
        </main>
    );
}
