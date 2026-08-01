import { useEffect, useState } from "react";
import { App, Button, Drawer, Form, Input, InputNumber, Select, Space, Table, Tag } from "antd";
import { Pencil, RefreshCw, Search, UsersRound } from "lucide-react";

import { getAdminUsers, updateAdminUser, type AdminUser } from "@/services/api/admin-users";

const formatTime = (value: string | null) => (value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "-");

export default function AdminUsersPage() {
    const { message } = App.useApp();
    const [keyword, setKeyword] = useState("");
    const [status, setStatus] = useState("");
    const [users, setUsers] = useState<AdminUser[]>([]);
    const [loading, setLoading] = useState(false);
    const [editing, setEditing] = useState<AdminUser | null>(null);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        setLoading(true);
        try {
            setUsers(await getAdminUsers(keyword, status));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "用户列表读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);

    const save = async (values: { displayName: string; status: AdminUser["status"]; role: AdminUser["role"]; balance: number; password?: string; remark?: string }) => {
        if (!editing) return;
        setSaving(true);
        try {
            await updateAdminUser(editing.id, values);
            message.success("用户信息已保存");
            setEditing(null);
            await load();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "用户更新失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="h-full overflow-y-auto bg-background text-foreground">
            <section className="mx-auto max-w-7xl px-6 py-8">
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><UsersRound className="size-4" />管理后台</div><h1 className="text-2xl font-semibold">用户管理</h1></div><Button icon={<RefreshCw className="size-4" />} onClick={() => void load()}>刷新</Button></div>
                <div className="mb-4 flex flex-wrap gap-2"><Input value={keyword} onChange={(event) => setKeyword(event.target.value)} onPressEnter={() => void load()} prefix={<Search className="size-4" />} placeholder="用户名、昵称或邮箱" className="!w-64" allowClear /><Select value={status || undefined} onChange={(value) => setStatus(value || "")} placeholder="全部状态" allowClear className="!w-32" options={[{ value: "active", label: "已启用" }, { value: "disabled", label: "已禁用" }]} /><Button type="primary" onClick={() => void load()}>查询</Button></div>
                <Table<AdminUser> rowKey="id" loading={loading} dataSource={users} scroll={{ x: 980 }} pagination={{ pageSize: 20, showSizeChanger: false }} columns={[{ title: "用户", key: "user", width: 190, render: (_, item) => <div><div className="font-medium">{item.displayName}</div><div className="mt-0.5 text-xs text-stone-500">@{item.username}</div></div> }, { title: "邮箱", dataIndex: "email", width: 210, ellipsis: true }, { title: "状态", dataIndex: "status", width: 100, render: (value) => <Tag color={value === "active" ? "success" : "error"}>{value === "active" ? "已启用" : "已禁用"}</Tag> }, { title: "额度", dataIndex: "balance", width: 110, render: (value) => `${value} 点` }, { title: "角色", dataIndex: "role", width: 100, render: (value) => value === "admin" ? "管理员" : "用户" }, { title: "创建时间", dataIndex: "createdAt", width: 170, render: formatTime }, { title: "最后登录", dataIndex: "lastLoginAt", width: 170, render: formatTime }, { title: "操作", key: "action", fixed: "right", width: 84, render: (_, item) => <Button type="text" icon={<Pencil className="size-4" />} onClick={() => setEditing(item)} aria-label="编辑用户" /> }]} />
            </section>
            <Drawer title="编辑用户" open={Boolean(editing)} onClose={() => setEditing(null)} width={440} destroyOnHidden>
                {editing ? <Form key={editing.id} layout="vertical" initialValues={editing} requiredMark={false} onFinish={save}>
                    <Form.Item label="用户名"><Input value={editing.username} disabled /></Form.Item>
                    <Form.Item label="邮箱"><Input value={editing.email} disabled /></Form.Item>
                    <Form.Item label="昵称" name="displayName" rules={[{ required: true, message: "请输入昵称" }]}><Input maxLength={32} /></Form.Item>
                    <Form.Item label="账户状态" name="status"><Select options={[{ value: "active", label: "启用" }, { value: "disabled", label: "禁用" }]} /></Form.Item>
                    <Form.Item label="角色" name="role"><Select options={[{ value: "user", label: "用户" }, { value: "admin", label: "管理员" }]} /></Form.Item>
                    <Form.Item label="账户额度" name="balance" extra="填写当前账户应保留的总点数；变更会写入额度流水。"><InputNumber min={0} precision={1} step={0.1} className="!w-full" addonAfter="点" /></Form.Item>
                    <Form.Item label="重置密码" name="password" extra="留空则保持原密码；设置后该用户所有设备需要重新登录。"><Input.Password placeholder="至少 8 位" /></Form.Item>
                    <Form.Item label="管理员备注" name="remark"><Input.TextArea maxLength={500} rows={3} /></Form.Item>
                    <Space className="w-full" direction="vertical" size={10}><Button type="primary" htmlType="submit" block loading={saving}>保存修改</Button><Button block onClick={() => setEditing(null)}>取消</Button></Space>
                </Form> : null}
            </Drawer>
        </main>
    );
}
