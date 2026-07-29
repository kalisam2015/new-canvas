import { useState } from "react";
import { App, Button, Form, Input, Modal, Segmented } from "antd";

import { login, register } from "@/services/api/account";
import { useUserStore } from "@/stores/use-user-store";

type Mode = "login" | "register";
type AuthFormValues = { account: string; username: string; displayName: string; email: string; password: string; confirmPassword: string };

export function AuthDialog() {
    const { message } = App.useApp();
    const open = useUserStore((state) => state.authDialogOpen);
    const close = useUserStore((state) => state.closeAuthDialog);
    const setUser = useUserStore((state) => state.setUser);
    const [mode, setMode] = useState<Mode>("login");
    const [submitting, setSubmitting] = useState(false);

    const submit = async (values: AuthFormValues) => {
        setSubmitting(true);
        try {
            const user = mode === "login" ? await login(values.account, values.password) : await register({ username: values.username, displayName: values.displayName, email: values.email, password: values.password });
            setUser(user);
            close();
            message.success(mode === "login" ? `欢迎回来，${user.displayName}` : "注册成功，欢迎使用 new-canvas");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "操作失败，请稍后重试");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal open={open} footer={null} centered destroyOnHidden onCancel={close} width={420} title="账户">
            <div className="pb-1 pt-2">
                <Segmented<Mode>
                    block
                    value={mode}
                    onChange={setMode}
                    options={[
                        { label: "登录", value: "login" },
                        { label: "注册", value: "register" },
                    ]}
                />
                <p className="mb-6 mt-5 text-sm leading-6 text-stone-500 dark:text-stone-400">{mode === "login" ? "登录后可使用账户相关功能。" : "创建账户，后续可使用额度与云端能力。"}</p>
                <Form key={mode} layout="vertical" requiredMark={false} onFinish={submit}>
                    {mode === "login" ? (
                        <Form.Item label="邮箱或用户名" name="account" rules={[{ required: true, message: "请输入邮箱或用户名" }]}>
                            <Input autoFocus autoComplete="username" placeholder="请输入邮箱或用户名" />
                        </Form.Item>
                    ) : null}
                    {mode === "register" ? (
                        <>
                            <Form.Item label="用户名" name="username" rules={[{ required: true, pattern: /^[A-Za-z0-9_]{3,32}$/, message: "使用 3-32 位字母、数字或下划线" }]}>
                                <Input autoFocus autoComplete="username" placeholder="3-32 位字母、数字或下划线" />
                            </Form.Item>
                            <Form.Item label="昵称" name="displayName">
                                <Input maxLength={32} placeholder="不填写时使用用户名" />
                            </Form.Item>
                            <Form.Item label="邮箱" name="email" rules={[{ required: true, type: "email", message: "请输入有效邮箱" }]}>
                                <Input autoComplete="email" placeholder="name@example.com" />
                            </Form.Item>
                        </>
                    ) : null}
                    <Form.Item label="密码" name="password" rules={[{ required: true, min: 8, message: "密码至少需要 8 位" }]}>
                        <Input.Password autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="至少 8 位" />
                    </Form.Item>
                    {mode === "register" ? (
                        <Form.Item label="确认密码" name="confirmPassword" dependencies={["password"]} rules={[{ required: true, message: "请再次输入密码" }, ({ getFieldValue }) => ({ validator: (_, value) => !value || getFieldValue("password") === value ? Promise.resolve() : Promise.reject(new Error("两次输入的密码不一致")) })]}>
                            <Input.Password autoComplete="new-password" placeholder="再次输入密码" />
                        </Form.Item>
                    ) : null}
                    <Button type="primary" htmlType="submit" block size="large" loading={submitting}>
                        {mode === "login" ? "登录" : "创建账户"}
                    </Button>
                </Form>
            </div>
        </Modal>
    );
}
