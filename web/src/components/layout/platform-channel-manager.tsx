import { useEffect, useMemo, useState } from "react";
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Tag, Tooltip } from "antd";
import { AudioLines, Bot, Eraser, FlaskConical, ListPlus, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";

import { createAdminChannel, deleteAdminChannel, getAdminChannels, getAdminChannelTypes, testAdminChannel, updateAdminChannel, type ChannelCapability, type ChannelType, type ChannelTypeDefinition, type PlatformChannel } from "@/services/api/channels";
import { usePlatformModelStore } from "@/stores/use-platform-model-store";

type ChannelForm = { name: string; channelType: ChannelType; baseUrl: string; apiKey?: string; models: string[]; modelCapabilities: Record<string, ChannelCapability[]>; settings?: { language?: string }; priority: number; weight: number; enabled: boolean };
const capabilityNames = { text: "文本", "video-analysis": "视频理解", image: "图片", audio: "音频", transcription: "语音转写", video: "视频" };
const protocolNames = { openai: "OpenAI", gemini: "Gemini", seedance: "Seedance", ark: "火山方舟", deepgram: "Deepgram" };
const typeIcons = { openai: Bot, gemini: Sparkles, seedance: Bot, ark: Bot, deepgram: AudioLines };
const fallbackTypeCapabilities: Record<ChannelType, ChannelCapability[]> = {
    openai: ["text", "video-analysis", "image", "audio", "video"],
    gemini: ["text", "image"],
    seedance: ["video"],
    ark: ["image", "video"],
    deepgram: ["transcription"],
};

export function PlatformChannelManager({ embedded = false }: { embedded?: boolean }) {
    const { message, modal } = App.useApp();
    const reloadPlatformModels = usePlatformModelStore((state) => state.load);
    const [items, setItems] = useState<PlatformChannel[]>([]);
    const [types, setTypes] = useState<ChannelTypeDefinition[]>([]);
    const [editing, setEditing] = useState<PlatformChannel | "new" | null>(null);
    const [loading, setLoading] = useState(false);

    const load = async () => {
        setLoading(true);
        try {
            const [channels, channelTypes] = await Promise.all([getAdminChannels(), getAdminChannelTypes()]);
            setItems(channels);
            setTypes(channelTypes);
            await reloadPlatformModels(true);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "渠道读取失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);
    const typeByValue = useMemo(() => new Map(types.map((item) => [item.value, item])), [types]);
    const capabilitiesByType = useMemo(
        () =>
            new Map(
                types.map((item) => [
                    item.value,
                    item.capabilities?.length ? item.capabilities : fallbackTypeCapabilities[item.value] || [],
                ]),
            ),
        [types],
    );

    const remove = (channel: PlatformChannel) =>
        modal.confirm({
            title: `删除渠道“${channel.name}”？`,
            content: "删除后，该渠道下的模型将立即停止生成。历史订单和价格快照仍保留。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                try {
                    await deleteAdminChannel(channel.id);
                    await load();
                    message.success("渠道已删除");
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "渠道删除失败");
                }
            },
        });

    return (
        <div className={embedded ? "min-h-[440px]" : ""}>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                    <div className="text-sm font-semibold">服务器渠道</div>
                    <div className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">密钥加密保存在后端。相同模型可存在于多个渠道，生成时由后端按优先级和权重自动路由。</div>
                </div>
                <Space size={6}>
                    <Tooltip title="刷新渠道">
                        <Button type="text" icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void load()} aria-label="刷新渠道" />
                    </Tooltip>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>新增渠道</Button>
                </Space>
            </div>

            <div className={embedded ? "max-h-[46vh] space-y-2 overflow-y-auto pr-1" : "space-y-2"}>
                {!loading && !items.length ? <div className="flex min-h-48 items-center justify-center border-y border-black/10 text-sm text-stone-500 dark:border-white/10">暂无渠道，请先新增服务器渠道。</div> : null}
                {items.map((channel) => {
                    const definition = typeByValue.get(channel.channelType);
                    const Icon = typeIcons[channel.channelType];
                    const capabilities = Object.values(channel.modelCapabilities).flat().filter((value, index, values) => values.indexOf(value) === index);
                    return (
                        <div key={channel.id} className="rounded-lg border border-black/10 px-4 py-3 dark:border-white/10">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium">{channel.name}</span>
                                        <Tag icon={<Icon className="size-3" />}>{definition?.label || channel.channelType}</Tag>
                                        <Tag>{protocolNames[channel.protocol]}</Tag>
                                        {channel.keyStatus === "不可用" ? <Tag color="error">密钥不可用，请重新填写</Tag> : null}
                                        {capabilities.map((capability) => <Tag key={capability}>{capabilityNames[capability]}</Tag>)}
                                    </div>
                                    <div className="mt-2 truncate text-xs text-stone-500 dark:text-stone-400" title={channel.baseUrl}>{channel.models.length} 个模型 · {channel.baseUrl}</div>
                                    {channel.channelType === "deepgram" ? <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">转写语言 {channel.settings?.language || "zh"} · 逐字时间点</div> : null}
                                    <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">优先级 {channel.priority} · 权重 {channel.weight}</div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    <Switch
                                        size="small"
                                        checked={channel.enabled}
                                        onChange={async (checked) => {
                                            try {
                                                await updateAdminChannel(channel.id, { enabled: checked });
                                                await load();
                                            } catch (error) {
                                                message.error(error instanceof Error ? error.message : "渠道状态更新失败");
                                            }
                                        }}
                                    />
                                    <Tooltip title={definition?.supportsModelTest ? "测试渠道" : "该类型不支持无消耗测试"}>
                                        <Button
                                            type="text"
                                            disabled={!definition?.supportsModelTest}
                                            icon={<FlaskConical className="size-4" />}
                                            onClick={async () => {
                                                try {
                                                    const result = await testAdminChannel(channel.id);
                                                    message.success(`连接正常，${result.latencyMs} ms，读取到 ${result.models.length} 个模型`);
                                                } catch (error) {
                                                    message.error(error instanceof Error ? error.message : "渠道测试失败");
                                                }
                                            }}
                                            aria-label="测试渠道"
                                        />
                                    </Tooltip>
                                    <Tooltip title="编辑渠道"><Button type="text" icon={<Pencil className="size-4" />} onClick={() => setEditing(channel)} aria-label="编辑渠道" /></Tooltip>
                                    <Tooltip title="删除渠道"><Button danger type="text" icon={<Trash2 className="size-4" />} onClick={() => remove(channel)} aria-label="删除渠道" /></Tooltip>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            <ChannelModal
                key={editing === "new" ? "new" : editing?.id || "closed"}
                editing={editing}
                types={types}
                capabilitiesByType={capabilitiesByType}
                onClose={() => setEditing(null)}
                onSaved={async () => {
                    setEditing(null);
                    await load();
                }}
            />
        </div>
    );
}

function ChannelModal({ editing, types, capabilitiesByType, onClose, onSaved }: { editing: PlatformChannel | "new" | null; types: ChannelTypeDefinition[]; capabilitiesByType: Map<ChannelType, ChannelCapability[]>; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<ChannelForm>();
    const [submitting, setSubmitting] = useState(false);
    const isNew = editing === "new";
    const channelType = Form.useWatch("channelType", form);
    const models = Form.useWatch("models", form) || [];
    const definition = types.find((item) => item.value === channelType);
    const allowedCapabilities = capabilitiesByType.get(channelType as ChannelType) || [];
    const initialValues = isNew
        ? { channelType: "openai" as const, baseUrl: "https://api.openai.com/v1", models: [], modelCapabilities: {}, priority: 0, weight: 1, enabled: true }
        : editing
          ? { ...editing, models: editing.models, modelCapabilities: editing.modelCapabilities, settings: editing.settings || {}, apiKey: "" }
          : undefined;

    const save = async (values: ChannelForm) => {
        setSubmitting(true);
        try {
            const baseUrl = values.baseUrl.trim().replace(/\/+$/, "");
            if (definition?.protocol === "openai" && !baseUrl.endsWith("/v1")) {
                form.setFields([{ name: "baseUrl", errors: ["OpenAI / New API 兼容渠道通常需要以 /v1 结尾，例如 https://你的域名/v1"] }]);
                return;
            }
            if (isNew) await createAdminChannel({ ...values, baseUrl, apiKey: values.apiKey || "", models: values.models, modelCapabilities: values.modelCapabilities, settings: values.settings, priority: values.priority, weight: values.weight });
            else if (editing) await updateAdminChannel(editing.id, { name: values.name, channelType: values.channelType, baseUrl, apiKey: values.apiKey || undefined, models: values.models, modelCapabilities: values.modelCapabilities, settings: values.settings, priority: values.priority, weight: values.weight, enabled: values.enabled });
            await onSaved();
            message.success(isNew ? "渠道已创建" : "渠道已更新");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "渠道保存失败");
        } finally {
            setSubmitting(false);
        }
    };

    const selectType = (value: ChannelType) => {
        const previous = types.find((item) => item.value === channelType);
        const next = types.find((item) => item.value === value);
        const currentBaseUrl = form.getFieldValue("baseUrl");
        if (!currentBaseUrl || currentBaseUrl === previous?.defaultBaseUrl) form.setFieldValue("baseUrl", next?.defaultBaseUrl || "");
        if (value === "deepgram") {
            form.setFieldsValue({ name: form.getFieldValue("name") || "Deepgram 语音转写", models: ["nova-3"], modelCapabilities: { "nova-3": ["transcription"] }, settings: { language: "zh" }, enabled: false });
            return;
        }
        const allowed = new Set((next?.capabilities?.length ? next.capabilities : fallbackTypeCapabilities[value]) || []);
        const currentModelCapabilities = form.getFieldValue("modelCapabilities") || {};
        form.setFieldValue("modelCapabilities", Object.fromEntries(models.map((model) => {
            const capabilities = (currentModelCapabilities[model] || []).filter((item: ChannelCapability) => allowed.has(item));
            const fallbackCapabilities = (next?.capabilities?.length ? next.capabilities : fallbackTypeCapabilities[value]) || [];
            return [model, capabilities.length ? capabilities : fallbackCapabilities.length === 1 ? fallbackCapabilities : []];
        })));
    };

    const updateModels = (values: string[]) => {
        const uniqueModels = Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
        const nextModels = channelType === "deepgram" ? uniqueModels.slice(0, 1) : uniqueModels;
        const current = form.getFieldValue("modelCapabilities") || {};
        form.setFieldsValue({
            models: nextModels,
            modelCapabilities: Object.fromEntries(nextModels.map((model) => [model, current[model]?.length ? current[model] : allowedCapabilities.length === 1 ? allowedCapabilities : []])),
        });
    };
    const addModels = (values: string[]) => updateModels([...(form.getFieldValue("models") || []), ...values]);
    return (
        <Modal title={isNew ? "新增渠道" : "编辑渠道"} open={Boolean(editing)} onCancel={onClose} footer={null} width={680} destroyOnHidden>
            {editing ? (
                <Form key={isNew ? "new" : editing.id} form={form} layout="vertical" initialValues={initialValues} onFinish={save} requiredMark="optional">
                    <div className="grid gap-x-4 md:grid-cols-2">
                        <Form.Item name="name" label="名称" rules={[{ required: true, message: "请输入渠道名称" }]}><Input placeholder="例如：OpenAI 主渠道" /></Form.Item>
                        <Form.Item name="channelType" label="渠道类型" rules={[{ required: true }]}>
                            <Select showSearch optionFilterProp="label" placeholder="搜索渠道类型" onChange={selectType} options={types.map((item) => ({ value: item.value, label: item.label }))} />
                        </Form.Item>
                    </div>
                    {definition ? <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-stone-500"><Tag>{protocolNames[definition.protocol]}</Tag><span>{definition.hint}</span></div> : null}
                    <Form.Item name="baseUrl" label="Base URL" extra={definition?.protocol === "openai" ? "OpenAI / New API 兼容渠道通常填写到 /v1。" : undefined} rules={[{ required: true, message: "请输入 Base URL" }, { type: "url", message: "请输入完整的 http 或 https 地址" }]}>
                        <Input placeholder={definition?.defaultBaseUrl || "https://api.example.com/v1"} onBlur={(event) => form.setFieldValue("baseUrl", event.target.value.trim().replace(/\/+$/, ""))} />
                    </Form.Item>
                    <Form.Item name="apiKey" label="API Key" extra={isNew ? (channelType === "deepgram" ? "可先留空保存，渠道会保持停用；填写后密钥只保存在服务器。" : "保存后密钥不会再次显示。") : "留空表示继续使用原密钥。"} rules={isNew && channelType !== "deepgram" ? [{ required: true, message: "请输入 API Key" }] : undefined}><Input.Password autoComplete="new-password" /></Form.Item>
                    {channelType === "deepgram" ? (
                        <Form.Item name={["settings", "language"]} label="转写语言" extra="中文口播建议使用 zh；多语言素材可选择 multi。" rules={[{ required: true, message: "请选择转写语言" }]}>
                            <Select options={[{ value: "zh", label: "中文（zh）" }, { value: "en", label: "英文（en）" }, { value: "multi", label: "多语言（multi）" }]} />
                        </Form.Item>
                    ) : null}
                    <Form.Item name="models" label="模型" extra="可直接输入模型名后按回车添加；相同模型可配置在多个渠道中。" rules={[{ required: true, message: "请至少填写一个模型" }]}>
                        <Select aria-label="渠道模型" mode="tags" showSearch tokenSeparators={[",", " ", "\n"]} optionFilterProp="label" placeholder="选择模型或添加自定义模型" maxCount={channelType === "deepgram" ? 1 : undefined} maxTagCount="responsive" listHeight={320} options={(definition?.modelOptions || []).map((model) => ({ value: model, label: model }))} onChange={updateModels} />
                    </Form.Item>
                    {models.length && channelType !== "deepgram" ? (
                        <div className="mb-4 border-y border-black/10 py-3 dark:border-white/10">
                            <div className="mb-1 text-sm font-medium">模型实际能力</div>
                            <div className="mb-3 text-xs text-stone-500 dark:text-stone-400">文本与视频理解分别配置；支持视频输入的多模态模型可以同时选择两项。</div>
                            <div className="space-y-2">
                                {models.map((model) => <Form.Item key={model} name={["modelCapabilities", model]} label={model} rules={[{ required: true, message: "请至少选择一项能力" }]} className="!mb-2"><Select aria-label={`${model} 实际能力`} mode="multiple" options={allowedCapabilities.map((capability) => ({ value: capability, label: capabilityNames[capability] }))} /></Form.Item>)}
                            </div>
                        </div>
                    ) : null}
                    <div className="mb-4 flex flex-wrap gap-2">
                        <Button size="small" icon={<Sparkles className="size-3.5" />} disabled={!definition?.recommendedModels.length} onClick={() => addModels(definition?.recommendedModels || [])}>填入推荐模型</Button>
                        <Button size="small" icon={<ListPlus className="size-3.5" />} disabled={!definition?.modelOptions.length} onClick={() => addModels(definition?.modelOptions || [])}>填入全部模型</Button>
                        <Button size="small" icon={<Eraser className="size-3.5" />} onClick={() => updateModels([])}>清空</Button>
                    </div>
                    <div className="flex flex-wrap items-start gap-4">
                        <Form.Item name="priority" label="优先级" extra="数值越高越优先。" rules={[{ required: true }]}><InputNumber min={0} max={1000} precision={0} className="!w-36" /></Form.Item>
                        <Form.Item name="weight" label="权重" extra="同优先级下按权重分流。" rules={[{ required: true }]}><InputNumber min={1} max={1000} precision={0} className="!w-36" /></Form.Item>
                        <Form.Item name="enabled" label="启用渠道" valuePropName="checked"><Switch /></Form.Item>
                    </div>
                    <div className="flex justify-end gap-2"><Button onClick={onClose} disabled={submitting}>取消</Button><Button type="primary" htmlType="submit" loading={submitting}>保存渠道</Button></div>
                </Form>
            ) : null}
        </Modal>
    );
}
