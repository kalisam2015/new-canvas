import { useEffect, useState } from "react";
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography } from "antd";
import { Bot, Eraser, FlaskConical, ListPlus, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";

import { createAdminChannel, deleteAdminChannel, getAdminChannels, getAdminChannelTypes, testAdminChannel, updateAdminChannel, type ChannelCapability, type ChannelType, type ChannelTypeDefinition, type PlatformChannel } from "@/services/api/channels";
import { usePlatformModelStore } from "@/stores/use-platform-model-store";

type ChannelForm = { name: string; channelType: ChannelType; baseUrl: string; apiKey?: string; models: string[]; modelCapabilities: Record<string, ChannelCapability[]>; priority: number; weight: number; enabled: boolean };
const capabilityNames = { text: "文本", image: "图片", audio: "音频", video: "视频" };
const protocolNames = { openai: "OpenAI", gemini: "Gemini" };
const typeIcons = { openai: Bot, gemini: Sparkles };

export default function AdminChannelsPage() {
    const { message, modal } = App.useApp();
    const reloadPlatformModels = usePlatformModelStore((state) => state.load);
    const [items, setItems] = useState<PlatformChannel[]>([]);
    const [types, setTypes] = useState<ChannelTypeDefinition[]>([]);
    const [editing, setEditing] = useState<PlatformChannel | "new" | null>(null);
    const [loading, setLoading] = useState(false);

    const load = async () => {
        setLoading(true);
        try {
            const [channels, channelTypes] = await Promise.all([getAdminChannels(), getAdminChannelTypes(), reloadPlatformModels(true)]);
            setItems(channels);
            setTypes(channelTypes);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "渠道读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);

    const remove = (channel: PlatformChannel) =>
        modal.confirm({
            title: `删除渠道“${channel.name}”？`,
            content: "删除后，该渠道下的模型将立即停止生成。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                await deleteAdminChannel(channel.id);
                await load();
            },
        });
    const typeByValue = new Map(types.map((item) => [item.value, item]));

    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-7xl">
                <div className="mb-6 flex items-end justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-semibold">渠道管理</h1>
                        <p className="mt-2 text-sm text-stone-500">供应商密钥仅在服务器加密保存。</p>
                    </div>
                    <Space>
                        <Button icon={<RefreshCw className="size-4" />} onClick={() => void load()}>
                            刷新
                        </Button>
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
                            新增渠道
                        </Button>
                    </Space>
                </div>
                <Table<PlatformChannel>
                    rowKey="id"
                    loading={loading}
                    dataSource={items}
                    scroll={{ x: 1200 }}
                    columns={[
                        { title: "名称", dataIndex: "name", width: 160 },
                        {
                            title: "渠道类型",
                            dataIndex: "channelType",
                            width: 170,
                            render: (value: ChannelType) => {
                                const Icon = typeIcons[value];
                                return (
                                    <span className="inline-flex items-center gap-2">
                                        <Icon className="size-4" />
                                        {typeByValue.get(value)?.label || value}
                                    </span>
                                );
                            },
                        },
                        { title: "适配协议", dataIndex: "protocol", width: 160, render: (value: PlatformChannel["protocol"]) => <Tag>{protocolNames[value]}</Tag> },
                        {
                            title: "模型能力",
                            width: 190,
                            render: (_, channel) => (
                                <Space size={[4, 4]} wrap>
                                    {Object.values(channel.modelCapabilities).flat().filter((value, index, values) => values.indexOf(value) === index).map((capability) => (
                                        <Tag key={capability}>{capabilityNames[capability]}</Tag>
                                    ))}
                                </Space>
                            ),
                        },
                        { title: "Base URL", dataIndex: "baseUrl", ellipsis: true },
                        {
                            title: "模型",
                            dataIndex: "models",
                            render: (models: string[]) => (
                                <Typography.Text ellipsis={{ tooltip: models.join(", ") }} className="max-w-56">
                                    {models.join(", ")}
                                </Typography.Text>
                            ),
                        },
                        { title: "优先级", dataIndex: "priority", width: 85 },
                        { title: "权重", dataIndex: "weight", width: 70 },
                        {
                            title: "启用",
                            dataIndex: "enabled",
                            width: 80,
                            render: (enabled, channel) => (
                                <Switch
                                    checked={enabled}
                                    onChange={async (checked) => {
                                        try {
                                            await updateAdminChannel(channel.id, { enabled: checked });
                                            await load();
                                        } catch (error) {
                                            message.error(error instanceof Error ? error.message : "渠道状态更新失败");
                                        }
                                    }}
                                />
                            ),
                        },
                        {
                            title: "操作",
                            width: 140,
                            render: (_, channel) => {
                                const definition = typeByValue.get(channel.channelType);
                                return (
                                    <Space>
                                        <Button
                                            type="text"
                                            disabled={!definition?.supportsModelTest}
                                            title={definition?.supportsModelTest ? "测试渠道" : "该类型不支持无消耗测试"}
                                            icon={<FlaskConical className="size-4" />}
                                            onClick={async () => {
                                                try {
                                                    const result = await testAdminChannel(channel.id);
                                                    message.success(`连接正常，${result.latencyMs} ms，读取到 ${result.models.length} 个模型`);
                                                } catch (error) {
                                                    message.error(error instanceof Error ? error.message : "渠道测试失败");
                                                }
                                            }}
                                        />
                                        <Button type="text" title="编辑渠道" icon={<Pencil className="size-4" />} onClick={() => setEditing(channel)} />
                                        <Button danger type="text" title="删除渠道" icon={<Trash2 className="size-4" />} onClick={() => remove(channel)} />
                                    </Space>
                                );
                            },
                        },
                    ]}
                />
            </div>
            <ChannelModal
                key={editing === "new" ? "new" : editing?.id || "closed"}
                editing={editing}
                types={types}
                onClose={() => setEditing(null)}
                onSaved={async () => {
                    setEditing(null);
                    await load();
                }}
            />
        </main>
    );
}

function ChannelModal({ editing, types, onClose, onSaved }: { editing: PlatformChannel | "new" | null; types: ChannelTypeDefinition[]; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<ChannelForm>();
    const isNew = editing === "new";
    const channelType = Form.useWatch("channelType", form);
    const models = Form.useWatch("models", form) || [];
    const definition = types.find((item) => item.value === channelType);
    const initialValues = isNew
        ? { channelType: "openai" as const, baseUrl: "https://api.openai.com/v1", models: [], modelCapabilities: {}, priority: 0, weight: 1, enabled: true }
        : editing
          ? { ...editing, models: editing.models, modelCapabilities: editing.modelCapabilities, apiKey: "" }
          : undefined;

    const save = async (values: ChannelForm) => {
        try {
            const baseUrl = values.baseUrl.trim().replace(/\/+$/, "");
            if (definition?.protocol === "openai" && !baseUrl.endsWith("/v1")) {
                form.setFields([{ name: "baseUrl", errors: ["OpenAI / New API 兼容渠道通常需要以 /v1 结尾，例如 https://你的域名/v1"] }]);
                return;
            }
            if (isNew) await createAdminChannel({ ...values, baseUrl, apiKey: values.apiKey || "", models: values.models, modelCapabilities: values.modelCapabilities, priority: values.priority, weight: values.weight });
            else if (editing)
                await updateAdminChannel(editing.id, {
                    name: values.name,
                    channelType: values.channelType,
                    baseUrl,
                    apiKey: values.apiKey || undefined,
                    models: values.models,
                    modelCapabilities: values.modelCapabilities,
                    priority: values.priority,
                    weight: values.weight,
                    enabled: values.enabled,
                });
            await onSaved();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "渠道保存失败");
        }
    };

    const selectType = (value: ChannelType) => {
        const previous = types.find((item) => item.value === channelType);
        const next = types.find((item) => item.value === value);
        const currentBaseUrl = form.getFieldValue("baseUrl");
        if (!currentBaseUrl || currentBaseUrl === previous?.defaultBaseUrl) form.setFieldValue("baseUrl", next?.defaultBaseUrl || "");
        const allowed = new Set(next?.capabilities || []);
        const currentModelCapabilities = form.getFieldValue("modelCapabilities") || {};
        form.setFieldValue(
            "modelCapabilities",
            Object.fromEntries(Object.entries(currentModelCapabilities).map(([model, capabilities]) => [model, (capabilities as ChannelCapability[]).filter((item) => allowed.has(item))])),
        );
    };

    const addModels = (models: string[]) => form.setFieldValue("models", Array.from(new Set([...(form.getFieldValue("models") || []), ...models])));
    return (
        <Modal title={isNew ? "新增渠道" : "编辑渠道"} open={Boolean(editing)} onCancel={onClose} footer={null} width={620} destroyOnHidden>
            {editing ? (
                <Form key={isNew ? "new" : editing.id} form={form} layout="vertical" initialValues={initialValues} onFinish={save} requiredMark="optional">
                    <Form.Item name="name" label="名称" rules={[{ required: true, message: "请输入渠道名称" }]}>
                        <Input placeholder="例如：OpenAI 主渠道" />
                    </Form.Item>
                    <Form.Item name="channelType" label="渠道类型" rules={[{ required: true }]}>
                        <Select
                            showSearch
                            optionFilterProp="label"
                            placeholder="搜索渠道类型"
                            onChange={selectType}
                            options={types.map((item) => ({ value: item.value, label: item.label }))}
                            optionRender={(option) => {
                                const Icon = typeIcons[option.data.value as ChannelType];
                                return (
                                    <div className="flex items-center gap-2">
                                        <Icon className="size-4" />
                                        <span>{option.data.label}</span>
                                    </div>
                                );
                            }}
                        />
                    </Form.Item>
                    {definition ? (
                        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm text-stone-500">
                            <Tag>{protocolNames[definition.protocol]}</Tag>
                            <span>{definition.hint}</span>
                        </div>
                    ) : null}
                    <div className="mb-5 rounded-lg border border-dashed border-black/10 px-3 py-2 text-xs text-stone-500 dark:border-white/10 dark:text-stone-400">
                        渠道能力会根据下方每个模型的实际能力自动汇总，无需重复设置。
                    </div>
                    <Form.Item
                        name="baseUrl"
                        label="Base URL"
                        extra={definition?.protocol === "openai" ? "OpenAI / New API 兼容渠道通常填写到 /v1，例如 https://api.example.com/v1。" : undefined}
                        rules={[
                            { required: true, message: "请输入 Base URL" },
                            { type: "url", message: "请输入完整的 http 或 https 地址" },
                        ]}
                    >
                        <Input
                            placeholder={definition?.defaultBaseUrl || "https://api.example.com/v1"}
                            onBlur={(event) => form.setFieldValue("baseUrl", event.target.value.trim().replace(/\/+$/, ""))}
                        />
                    </Form.Item>
                    <Form.Item name="apiKey" label="API Key" extra={isNew ? "保存后密钥不会再次显示。" : "留空表示继续使用原密钥。"} rules={isNew ? [{ required: true, message: "请输入 API Key" }] : undefined}>
                        <Input.Password autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item name="models" label="模型" extra="搜索预设模型，或直接输入名称后按回车添加。相同模型可以配置在多个渠道中，由后端自动路由。" rules={[{ required: true, message: "请至少填写一个模型" }]}>
                        <Select
                            aria-label="渠道模型"
                            mode="tags"
                            showSearch
                            tokenSeparators={[",", " ", "\n"]}
                            optionFilterProp="label"
                            placeholder="选择模型或添加自定义模型"
                            maxTagCount="responsive"
                            listHeight={320}
                            options={(definition?.modelOptions || []).map((model) => ({ value: model, label: model }))}
                        />
                    </Form.Item>
                    {models.length ? (
                        <div className="mb-5 space-y-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
                            <div className="text-sm font-medium">模型实际能力</div>
                            <div className="text-xs text-stone-500">每个模型只勾选实际可调用的能力；模型不会再继承整个渠道的能力。</div>
                            {models.map((model) => (
                                <Form.Item key={model} name={["modelCapabilities", model]} label={model} rules={[{ required: true, message: "请至少选择一项能力" }]} className="!mb-2">
                                    <Select aria-label={`${model} 实际能力`} mode="multiple" options={(definition?.capabilities || []).map((capability) => ({ value: capability, label: capabilityNames[capability] }))} />
                                </Form.Item>
                            ))}
                        </div>
                    ) : null}
                    <div className="mb-5 flex flex-wrap gap-2">
                        <Button size="small" icon={<Sparkles className="size-3.5" />} disabled={!definition?.recommendedModels.length} onClick={() => addModels(definition?.recommendedModels || [])}>
                            填入推荐模型
                        </Button>
                        <Button size="small" icon={<ListPlus className="size-3.5" />} disabled={!definition?.modelOptions.length} onClick={() => addModels(definition?.modelOptions || [])}>
                            填入全部模型
                        </Button>
                        <Button size="small" icon={<Eraser className="size-3.5" />} onClick={() => form.setFieldValue("models", [])}>
                            清空
                        </Button>
                    </div>
                    <Space className="w-full" align="start">
                        <Form.Item name="priority" label="优先级" extra="数值越高越优先。" rules={[{ required: true }]}>
                            <InputNumber min={0} max={1000} precision={0} className="!w-36" />
                        </Form.Item>
                        <Form.Item name="weight" label="权重" extra="同优先级下按权重分流。" rules={[{ required: true }]}>
                            <InputNumber min={1} max={1000} precision={0} className="!w-36" />
                        </Form.Item>
                    </Space>
                    <Form.Item name="enabled" label="启用渠道" valuePropName="checked">
                        <Switch />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block>
                        保存渠道
                    </Button>
                </Form>
            ) : null}
        </Modal>
    );
}
