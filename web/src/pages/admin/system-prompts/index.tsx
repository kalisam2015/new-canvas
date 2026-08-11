import { useEffect, useMemo, useState } from "react";
import { App, Button, Card, Drawer, Form, Input, Select, Switch, Table, Tag } from "antd";
import { FileText, RefreshCw } from "lucide-react";

import { getAdminSystemPromptTemplates, updateAdminSystemPromptTemplate, type SystemPromptTemplate } from "@/services/api/system-prompts";

const scopeNames: Record<string, string> = {
    image: "生图",
    video: "视频",
    "video-analysis": "视频理解",
    audio: "音频",
    text: "文本",
    detail: "详情图",
};

type PromptFormValues = Pick<SystemPromptTemplate, "name" | "description" | "content" | "enabled"> & { detailPlanner?: string; detailGeneration?: string };

function parseDetailPromptConfig(content: string) {
    try {
        const value = JSON.parse(content) as { planner?: string; generation?: string };
        return { planner: value.planner || "", generation: value.generation || "" };
    } catch {
        return { planner: "", generation: "" };
    }
}

export default function AdminSystemPromptsPage() {
    const { message } = App.useApp();
    const [items, setItems] = useState<SystemPromptTemplate[]>([]);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [scope, setScope] = useState("all");
    const [editing, setEditing] = useState<SystemPromptTemplate | null>(null);

    const load = async () => {
        setLoading(true);
        try {
            setItems((await getAdminSystemPromptTemplates()).items);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "内置提示词读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
    }, []);

    const filtered = useMemo(() => (scope === "all" ? items : items.filter((item) => item.scope === scope)), [items, scope]);

    const toggle = async (item: SystemPromptTemplate, enabled: boolean) => {
        try {
            const next = await updateAdminSystemPromptTemplate(item.key, { enabled });
            setItems((values) => values.map((value) => (value.key === item.key ? next : value)));
            message.success(enabled ? "内置提示词已启用" : "内置提示词已关闭");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "内置提示词保存失败");
        }
    };

    const save = async (values: PromptFormValues) => {
        if (!editing) return;
        setSaving(true);
        try {
            const { name: _name, detailPlanner, detailGeneration, ...editableValues } = values;
            const input = editing.key === "image.detail" ? { ...editableValues, content: JSON.stringify({ planner: detailPlanner?.trim() || "", generation: detailGeneration?.trim() || "" }) } : editableValues;
            const next = await updateAdminSystemPromptTemplate(editing.key, input);
            setItems((values) => values.map((value) => (value.key === next.key ? next : value)));
            setEditing(null);
            message.success("内置提示词已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "内置提示词保存失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-6xl">
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                            <FileText className="size-4" />
                            管理后台
                        </div>
                        <h1 className="text-2xl font-semibold">内置提示词管理</h1>
                        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">单独管理各功能默认追加或调用的内置提示词模板，不和“提示词管理”的外部来源/提示词库混在一起。</p>
                        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">关闭这里只会停止追加对应默认提示词，不会关闭功能本身。</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Select value={scope} className="w-36" onChange={setScope} options={[{ value: "all", label: "全部能力" }, ...Object.entries(scopeNames).map(([value, label]) => ({ value, label }))]} />
                        <Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void load()}>
                            刷新
                        </Button>
                    </div>
                </div>

                <Card bordered={false}>
                    <Table<SystemPromptTemplate>
                        rowKey="key"
                        loading={loading}
                        dataSource={filtered}
                        pagination={false}
                        scroll={{ x: 980 }}
                        columns={[
                            { title: "功能位", dataIndex: "name", width: 190, render: (name, item) => <div><div className="font-medium">{name}</div><div className="mt-0.5 text-xs text-stone-500">{item.key}</div></div> },
                            { title: "能力", dataIndex: "scope", width: 110, render: (value) => <Tag>{scopeNames[value] || value}</Tag> },
                            { title: "说明", dataIndex: "description", ellipsis: true },
                            { title: "状态", dataIndex: "enabled", width: 100, render: (value) => value ? <Tag color="green">启用</Tag> : <Tag>关闭</Tag> },
                            { title: "内容", dataIndex: "content", width: 120, render: (value: string) => value?.trim() ? `${value.trim().length} 字` : "空" },
                            { title: "启用", key: "enabled", width: 90, render: (_, item) => <Switch size="small" checked={item.enabled} onChange={(checked) => void toggle(item, checked)} /> },
                            { title: "操作", key: "action", fixed: "right", width: 90, render: (_, item) => <Button type="link" className="px-0" onClick={() => setEditing(item)}>编辑</Button> },
                        ]}
                    />
                </Card>
            </div>
            <BuiltinPromptDrawer item={editing} saving={saving} onClose={() => setEditing(null)} onSave={save} />
        </main>
    );
}

function BuiltinPromptDrawer({ item, saving, onClose, onSave }: { item: SystemPromptTemplate | null; saving: boolean; onClose: () => void; onSave: (values: PromptFormValues) => Promise<void> }) {
    const [form] = Form.useForm<PromptFormValues>();

    useEffect(() => {
        if (item) {
            const detail = item.key === "image.detail" ? parseDetailPromptConfig(item.content) : null;
            form.setFieldsValue({ name: item.name, description: item.description, content: item.content, enabled: item.enabled, detailPlanner: detail?.planner, detailGeneration: detail?.generation });
        }
    }, [form, item]);

    return (
        <Drawer title={item ? `编辑：${item.name}` : "编辑内置提示词"} open={Boolean(item)} width={680} onClose={onClose} destroyOnClose>
            <Form form={form} layout="vertical" onFinish={(values) => void onSave(values)}>
                <Form.Item label="功能名称">
                    <Input value={item?.name} disabled />
                </Form.Item>
                <Form.Item label="说明" name="description">
                    <Input.TextArea rows={2} maxLength={500} />
                </Form.Item>
                {item?.key === "image.detail" ? (
                    <>
                        <Form.Item label="文本视觉策划规则" name="detailPlanner" rules={[{ required: true, message: "请输入文本视觉策划规则" }]}>
                            <Input.TextArea rows={8} placeholder="描述文本模型如何理解商品图片、用户需求、卖点和详情页结构。" />
                        </Form.Item>
                        <Form.Item label="最终生图规则" name="detailGeneration" rules={[{ required: true, message: "请输入最终生图规则" }]}>
                            <Input.TextArea rows={10} placeholder="描述生图模型如何生成详情图，以及商品一致性、禁用文字和留白要求。" />
                        </Form.Item>
                    </>
                ) : (
                    <Form.Item label="提示词内容" name="content">
                        <Input.TextArea rows={16} placeholder="这里填写该功能默认追加或使用的内置提示词。" />
                    </Form.Item>
                )}
                <Form.Item label="启用" name="enabled" valuePropName="checked">
                    <Switch />
                </Form.Item>
                <div className="flex justify-end gap-2">
                    <Button onClick={onClose}>取消</Button>
                    <Button type="primary" htmlType="submit" loading={saving}>保存</Button>
                </div>
            </Form>
        </Drawer>
    );
}
