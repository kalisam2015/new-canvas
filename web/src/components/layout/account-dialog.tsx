import { useEffect, useState } from "react";
import { App, Avatar, Button, Form, Input, Modal, Tabs } from "antd";
import { UserRound } from "lucide-react";

import { changePassword, updateProfile } from "@/services/api/account";
import { getBillingSummary } from "@/services/api/billing";
import { useUserStore } from "@/stores/use-user-store";

export function AccountDialog() {
    const { message } = App.useApp();
    const open = useUserStore((state) => state.accountDialogOpen);
    const close = useUserStore((state) => state.closeAccountDialog);
    const user = useUserStore((state) => state.user);
    const setUser = useUserStore((state) => state.setUser);
    const clearSession = useUserStore((state) => state.clearSession);
    const [savingProfile, setSavingProfile] = useState(false);
    const [savingPassword, setSavingPassword] = useState(false);
    const [balance, setBalance] = useState<number>();

    useEffect(() => {
        let active = true;
        if (!open || !user) return;
        void getBillingSummary().then((summary) => { if (active) setBalance(summary.balance); }).catch(() => { if (active) setBalance(undefined); });
        return () => { active = false; };
    }, [open, user?.id]);

    if (!user) return null;

    const saveProfile = async (values: { displayName: string; avatarUrl?: string }) => {
        setSavingProfile(true);
        try {
            setUser(await updateProfile({ displayName: values.displayName, avatarUrl: values.avatarUrl || "" }));
            message.success("个人信息已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "个人信息保存失败");
        } finally {
            setSavingProfile(false);
        }
    };

    const savePassword = async (values: { currentPassword: string; newPassword: string }) => {
        setSavingPassword(true);
        try {
            await changePassword(values.currentPassword, values.newPassword);
            clearSession();
            close();
            message.success("密码已修改，请重新登录");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "密码修改失败");
        } finally {
            setSavingPassword(false);
        }
    };

    return <Modal open={open} footer={null} centered destroyOnHidden onCancel={close} width={520} title="个人中心">
        <Tabs items={[
            {
                key: "profile",
                label: "个人信息",
                children: <Form key={`${user.id}-${user.displayName}-${user.avatarUrl}`} layout="vertical" initialValues={user} requiredMark={false} onFinish={saveProfile}>
                    <div className="mb-5 flex items-center gap-3 rounded-lg bg-stone-50 px-4 py-3 dark:bg-stone-900">
                        <Avatar size={42} src={user.avatarUrl || undefined} icon={<UserRound className="size-5" />} className="bg-stone-200 text-stone-700 dark:bg-stone-700 dark:text-stone-100" />
                        <div className="min-w-0"><div className="truncate font-medium">{user.displayName}</div><div className="mt-0.5 truncate text-xs text-stone-500 dark:text-stone-400">@{user.username}</div></div>
                        <div className="ml-auto shrink-0 text-right"><div className="text-xs text-stone-500 dark:text-stone-400">当前可用额度</div><div className="mt-1 text-lg font-semibold tabular-nums">{balance ?? "--"}<span className="ml-1 text-xs font-normal text-stone-500">点</span></div></div>
                    </div>
                    <Form.Item label="用户名"><Input value={user.username} disabled /></Form.Item>
                    <Form.Item label="邮箱"><Input value={user.email} disabled /></Form.Item>
                    <Form.Item label="昵称" name="displayName" rules={[{ required: true, message: "请输入昵称" }, { max: 32, message: "昵称不能超过 32 个字符" }]}><Input maxLength={32} /></Form.Item>
                    <Form.Item label="头像地址" name="avatarUrl" extra="可选，填写 http 或 https 图片地址；不填写时显示默认头像。"><Input placeholder="https://example.com/avatar.png" /></Form.Item>
                    <Button type="primary" htmlType="submit" block loading={savingProfile}>保存个人信息</Button>
                </Form>,
            },
            {
                key: "password",
                label: "修改密码",
                children: <Form layout="vertical" requiredMark={false} onFinish={savePassword}>
                    <p className="mb-5 text-sm leading-6 text-stone-500 dark:text-stone-400">修改成功后，所有设备都需要使用新密码重新登录。</p>
                    <Form.Item label="当前密码" name="currentPassword" rules={[{ required: true, message: "请输入当前密码" }]}><Input.Password autoComplete="current-password" /></Form.Item>
                    <Form.Item label="新密码" name="newPassword" rules={[{ required: true, min: 8, message: "新密码至少需要 8 位" }]}><Input.Password autoComplete="new-password" /></Form.Item>
                    <Form.Item label="确认新密码" name="confirmPassword" dependencies={["newPassword"]} rules={[{ required: true, message: "请再次输入新密码" }, ({ getFieldValue }) => ({ validator(_, value) { return !value || getFieldValue("newPassword") === value ? Promise.resolve() : Promise.reject(new Error("两次输入的密码不一致")); } })]}><Input.Password autoComplete="new-password" /></Form.Item>
                    <Button type="primary" htmlType="submit" block loading={savingPassword}>修改密码</Button>
                </Form>,
            },
        ]} />
    </Modal>;
}
