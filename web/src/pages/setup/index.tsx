import { useState } from "react";
import { App, Button, Card, Form, Input } from "antd";
import { ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { initializeSetup } from "@/services/api/account";
import { useUserStore } from "@/stores/use-user-store";

export default function SetupPage() {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const setUser = useUserStore((state) => state.setUser);
    const [saving, setSaving] = useState(false);

    const submit = async (values: { username: string; password: string; confirmPassword: string }) => {
        setSaving(true);
        try {
            const user = await initializeSetup({ ...values, displayName: "", email: "" });
            setUser(user);
            message.success("管理员账号已创建");
            navigate("/", { replace: true });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "初始化失败，请稍后重试");
        } finally {
            setSaving(false);
        }
    };

    return <main className="flex min-h-dvh items-center justify-center bg-background px-5 py-10 text-foreground">
        <Card className="w-full max-w-md" bordered={false}>
            <div className="mb-7"><div className="mb-4 flex size-10 items-center justify-center rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900"><ShieldCheck className="size-5" /></div><h1 className="text-2xl font-semibold">欢迎使用 new-canvas</h1><p className="mt-2 text-sm leading-6 text-stone-500 dark:text-stone-400">首次使用，请先设置管理员账号。完成后将自动登录并进入系统。</p></div>
            <Form layout="vertical" requiredMark={false} onFinish={submit}>
                <Form.Item label="管理员用户名" name="username" rules={[{ required: true, pattern: /^[A-Za-z0-9_]{3,32}$/, message: "使用 3-32 位字母、数字或下划线" }]}><Input autoFocus autoComplete="username" /></Form.Item>
                <Form.Item label="密码" name="password" rules={[{ required: true, min: 8, message: "密码至少 8 位" }]}><Input.Password autoComplete="new-password" /></Form.Item>
                <Form.Item label="确认密码" name="confirmPassword" dependencies={["password"]} rules={[{ required: true, message: "请再次输入密码" }, ({ getFieldValue }) => ({ validator: (_, value) => !value || getFieldValue("password") === value ? Promise.resolve() : Promise.reject(new Error("两次输入的密码不一致")) })]}><Input.Password autoComplete="new-password" /></Form.Item>
                <Button type="primary" htmlType="submit" size="large" block loading={saving}>创建管理员并进入系统</Button>
            </Form>
        </Card>
    </main>;
}
