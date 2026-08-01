import { useEffect, useState } from "react";
import { Alert, App, Button, Drawer, Form, Input, InputNumber, Select, Space, Switch, Table, Tag } from "antd";
import { BadgeDollarSign, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { createPricingRule, deletePricingRule, getPlatformModelOptions, getPlatformServiceOptions, getPricingRules, updatePricingRule, type PlatformModelOption, type PlatformServiceOption, type PricingRule, type VideoPricingTier } from "@/services/api/billing";
import { getAdminChannels, type PlatformChannel } from "@/services/api/channels";

const names = { text: "文本", "video-analysis": "视频理解", image: "图片", audio: "音频", transcription: "语音转写", video: "视频" };
const operations = {
    image: [
        { value: "*", label: "不限操作（文生图和图生图同价）" },
        { value: "generate", label: "文生图" },
        { value: "edit", label: "图生图（编辑）" },
    ],
    video: [{ value: "generate", label: "生成视频" }],
    "video-analysis": [{ value: "analyze", label: "分析视频" }],
    audio: [{ value: "generate", label: "生成音频" }],
    transcription: [{ value: "transcription", label: "语音转写（Deepgram 逐字时间点）" }],
    text: [{ value: "generate", label: "生成文本" }],
};
const billingModes = [
    { value: "fixed", label: "固定点数/请求" },
    { value: "per_item", label: "按图片张数" },
    { value: "per_second", label: "按秒" },
    { value: "per_1k_chars", label: "每千字符" },
    { value: "per_1k_tokens", label: "每千输入 Token（估算）" },
];
const capabilityBillingModes = { image: ["per_item"], video: ["per_second"], "video-analysis": ["fixed"], audio: ["fixed", "per_second", "per_1k_chars"], transcription: ["per_second"], text: ["fixed", "per_1k_chars", "per_1k_tokens"] };
type Values = {
    capability: keyof typeof names;
    model: string;
    operation: string;
    billingMode: PricingRule["billingMode"];
    credits: number;
    unitCredits: number;
    priority: number;
    enabled: boolean;
    remark: string;
    useImageConditions?: boolean;
    size?: string;
    quality?: string;
    duration?: number;
    resolution?: string;
    ratio?: string;
    generateAudio?: boolean;
    format?: string;
    tokenTier?: string;
    charsPerSecond?: number;
    videoTiers?: Array<{ resolution?: string; credits?: number }>;
};

export default function AdminBillingPage() {
    const { message, modal } = App.useApp();
    const [items, setItems] = useState<PricingRule[]>([]);
    const [models, setModels] = useState<PlatformModelOption[]>([]);
    const [services, setServices] = useState<PlatformServiceOption[]>([]);
    const [channels, setChannels] = useState<PlatformChannel[]>([]);
    const [editing, setEditing] = useState<PricingRule | "new" | null>(null);
    const [loading, setLoading] = useState(false);
    const load = async () => {
        setLoading(true);
        try {
            const [rules, modelItems, serviceItems, channelItems] = await Promise.all([getPricingRules(), getPlatformModelOptions(), getPlatformServiceOptions(), getAdminChannels()]);
            setItems(rules);
            setModels(modelItems);
            setServices(serviceItems);
            setChannels(channelItems);
        } catch (e) {
            message.error(e instanceof Error ? e.message : "计费规则读取失败");
        } finally {
            setLoading(false);
        }
    };
    const remove = (rule: PricingRule) =>
        modal.confirm({
            title: `删除规则 #${rule.ruleNumber}（${rule.model === "*" ? "不限模型" : rule.model}）？`,
            content: "删除后只影响后续生成的价格匹配；历史订单、价格快照和消费记录会完整保留。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                try {
                    await deletePricingRule(rule.id);
                    await load();
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "计费规则删除失败");
                }
            },
        });
    const toggleEnabled = (rule: PricingRule) =>
        modal.confirm({
            title: `${rule.enabled ? "停用" : "启用"}规则 #${rule.ruleNumber}（${rule.model === "*" ? "不限模型" : rule.model}）？`,
            content: rule.enabled ? "停用后，新生成请求不会再使用此规则；已有订单和消费记录不受影响。" : "启用后，此规则会重新参与新生成请求的价格匹配。",
            okText: rule.enabled ? "停用" : "启用",
            okButtonProps: rule.enabled ? { danger: true } : undefined,
            cancelText: "取消",
            onOk: async () => {
                try {
                    await updatePricingRule(rule.id, { enabled: !rule.enabled });
                    await load();
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "计费规则状态更新失败");
                }
            },
        });
    useEffect(() => { void load(); }, []);
    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-7xl">
                <div className="mb-6 flex items-end justify-between">
                    <div>
                        <div className="mb-2 flex items-center gap-2 text-sm text-stone-500">
                            <BadgeDollarSign className="size-4" />
                            管理后台
                        </div>
                        <h1 className="text-2xl font-semibold">计费规则</h1>
                        <p className="mt-2 text-sm text-stone-500">按能力、操作、模型和参数条件匹配价格。</p>
                    </div>
                    <Space>
                        <Button icon={<RefreshCw className="size-4" />} onClick={() => void load()}>
                            刷新
                        </Button>
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
                            新增规则
                        </Button>
                    </Space>
                </div>
                <Table<PricingRule>
                    rowKey="id"
                    loading={loading}
                    dataSource={items}
                    scroll={{ x: 1000 }}
                    columns={[
                        { title: "编号", dataIndex: "ruleNumber", width: 80, render: (value) => `#${value}` },
                        { title: "能力", dataIndex: "capability", render: (v) => names[v as keyof typeof names] },
                        { title: "模型", dataIndex: "model", render: (value) => (value === "*" ? "不限模型" : value) },
                        { title: "操作", dataIndex: "operation", render: (value, rule) => operationLabel(rule.capability, value) },
                        { title: "优先级", dataIndex: "priority", width: 80 },
                        { title: "计费方式", dataIndex: "billingMode", render: (v) => billingModes.find((i) => i.value === v)?.label || v },
                        { title: "价格", render: (_, r) => pricingLabel(r) },
                        {
                            title: "条件",
                            dataIndex: "conditions",
                            render: (v, rule) => pricingConditions(v, rule),
                        },
                        {
                            title: "状态",
                            dataIndex: "enabled",
                            render: (enabled, rule) => (
                                <Space size={6}>
                                    <Switch size="small" checked={enabled} onChange={() => toggleEnabled(rule)} aria-label={`${enabled ? "停用" : "启用"}计费规则`} />
                                    <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag>
                                </Space>
                            ),
                        },
                        {
                            title: "操作",
                            render: (_, r) => (
                                <Space size={0}>
                                    <Button type="text" icon={<Pencil className="size-4" />} title="编辑计费规则" onClick={() => setEditing(r)} />
                                    <Button danger type="text" icon={<Trash2 className="size-4" />} title="删除计费规则" onClick={() => remove(r)} />
                                </Space>
                            ),
                        },
                    ]}
                />
            </div>
            <RuleDrawer
                key={editing === "new" ? "new" : editing?.id || "closed"}
                editing={editing}
                models={models}
                services={services}
                channels={channels}
                onClose={() => setEditing(null)}
                onSaved={async () => {
                    setEditing(null);
                    await load();
                }}
            />
        </main>
    );
}

function operationLabel(capability: keyof typeof operations, operation: string) {
    return operations[capability]?.find((item) => item.value === operation)?.label || operation;
}

function pricingLabel(rule: PricingRule) {
    if (rule.capability === "video" && rule.billingMode !== "per_second") return "旧版规则，需重建";
    if (rule.capability === "video") return `${rule.unitCredits} 点/秒${Array.isArray(rule.conditions.videoTiers) && rule.conditions.videoTiers.length ? ` · ${rule.conditions.videoTiers.length} 个分辨率单价` : ""}`;
    if (rule.billingMode === "per_item") return `${rule.unitCredits} 点/张`;
    if (rule.billingMode === "per_second") return `${rule.unitCredits} 点/秒${rule.capability === "audio" && rule.operation === "generate" && rule.conditions.charsPerSecond ? ` · ${rule.conditions.charsPerSecond} 字/秒` : ""}`;
    if (rule.billingMode === "per_1k_chars") return `${rule.credits} + ${rule.unitCredits} 点/千字符`;
    if (rule.billingMode === "per_1k_tokens") return `${rule.credits} + ${rule.unitCredits} 点/千输入 Token（估算）`;
    return `${rule.credits} 点/请求`;
}

function pricingConditions(conditions: PricingRule["conditions"], rule?: PricingRule) {
    const tiers: VideoPricingTier[] = Array.isArray(conditions.videoTiers) ? conditions.videoTiers : [];
    return (
        <Space size={[4, 4]} wrap>
            {rule?.capability === "video" && rule.billingMode !== "per_second" ? <Tag color="warning">旧版规则，请删除后按每秒计费重建</Tag> : null}
            {tiers.map((tier, index) => (
                <Tag key={`${String(tier.resolution)}-${index}`} color="blue">
                    {tier.resolution || "不限分辨率"}：{tier.credits} 点/秒
                </Tag>
            ))}
            {Object.entries(conditions || {})
                .filter(([key]) => key !== "videoTiers")
                .map(([key, value]) => (
                    <Tag key={key}>{conditionLabel(key)}：{String(value)}</Tag>
                ))}
        </Space>
    );
}

function conditionLabel(key: string) {
    return ({ size: "尺寸", quality: "清晰度", duration: "时长", resolution: "分辨率", ratio: "比例", generateAudio: "包含音频", format: "格式", tokenTier: "Token 档位", charsPerSecond: "每秒字符数" } as Record<string, string>)[key] || key;
}

function RuleDrawer({ editing, models, services, channels, onClose, onSaved }: { editing: PricingRule | "new" | null; models: PlatformModelOption[]; services: PlatformServiceOption[]; channels: PlatformChannel[]; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<Values>();
    const capability = Form.useWatch("capability", form) || "image";
    const operation = Form.useWatch("operation", form) || "generate";
    const billingMode = Form.useWatch("billingMode", form) || "per_item";
    const useImageConditions = Form.useWatch("useImageConditions", form) || false;
    const transcriptionService = services.find((item) => item.capability === "transcription" && item.operation === "transcription");
    const transcriptionChannel = channels.find((item) => item.channelType === "deepgram" && item.enabled && item.models.length > 0);
    const transcriptionModel = transcriptionService?.name || (transcriptionChannel ? `deepgram-${transcriptionChannel.models[0]}` : "");
    const isTranscription = capability === "transcription" && operation === "transcription";
    const isAudioPerSecond = capability === "audio" && operation === "generate" && billingMode === "per_second";
    const isNew = editing === "new";
    const displayedTranscriptionModel = isNew ? transcriptionModel : editing && editing !== "new" ? editing.model : transcriptionModel;
    const initial = isNew
        ? { capability: "image", operation: "generate", billingMode: "per_item", credits: 0, unitCredits: 1, charsPerSecond: 5, format: "*", priority: 0, enabled: true, useImageConditions: false, videoTiers: [] }
        : editing
          ? {
                ...editing,
                ...(editing.capability === "image" ? { billingMode: "per_item", credits: 0, useImageConditions: Boolean(editing.conditions.size || editing.conditions.quality) } : {}),
                ...(editing.capability === "transcription" && editing.operation === "transcription" ? { billingMode: "per_second", credits: 0 } : {}),
                ...editing.conditions,
                ...(editing.capability === "audio" || editing.capability === "transcription" ? { format: editing.conditions.format || "*" } : {}),
                ...(editing.capability === "video" && Array.isArray(editing.conditions.videoTiers) ? { videoTiers: editing.conditions.videoTiers } : {}),
            }
          : undefined;
    useEffect(() => {
        if (isTranscription && displayedTranscriptionModel && form.getFieldValue("model") !== displayedTranscriptionModel) {
            form.setFieldValue("model", displayedTranscriptionModel);
        }
    }, [displayedTranscriptionModel, form, isTranscription]);
    const save = async (v: Values) => {
        const conditionKeys = v.capability === "image" ? (v.useImageConditions ? ["size", "quality"] : []) : v.capability === "video" ? ["ratio", "generateAudio"] : v.capability === "transcription" ? ["format"] : v.capability === "audio" ? ["format", ...(v.operation === "generate" && v.billingMode === "per_second" ? ["charsPerSecond"] : [])] : v.capability === "text" ? ["tokenTier"] : [];
        const conditions: PricingRule["conditions"] = Object.fromEntries(conditionKeys.map((k) => [k, v[k as keyof Values]]).filter(([, value]) => value !== undefined && value !== "" && value !== "*"));
        if (v.capability === "video" && v.videoTiers?.length) conditions.videoTiers = v.videoTiers.map((tier) => ({ resolution: tier.resolution?.trim() || "", credits: tier.credits || 0 }));
        const mode = v.capability === "image" ? "per_item" : v.capability === "video" || v.capability === "transcription" ? "per_second" : v.billingMode;
        const credits = mode === "per_item" || v.capability === "video" || v.capability === "transcription" || (v.capability === "audio" && v.operation === "generate" && mode === "per_second") ? 0 : v.credits || 0;
        const unitCredits = mode === "fixed" ? 0 : v.unitCredits || 0;
        try {
            const model = v.capability === "transcription" ? displayedTranscriptionModel : v.model;
            if (isNew && v.capability === "transcription" && !model) {
                message.error("请先在渠道管理中启用 Deepgram 语音转写渠道并配置 API Key");
                return;
            }
            if (isNew) await createPricingRule({ capability: v.capability, model, operation: v.operation, billingMode: mode, credits, unitCredits, priority: v.priority || 0, conditions, enabled: v.enabled, remark: v.remark || "" });
            else if (editing) await updatePricingRule(editing.id, { billingMode: mode, credits, unitCredits, priority: v.priority || 0, conditions, enabled: v.enabled, remark: v.remark || "" });
            await onSaved();
        } catch (e) {
            message.error(e instanceof Error ? e.message : "保存失败");
        }
    };
    return (
        <Drawer title={isNew ? "新增计费规则" : `编辑计费规则 #${editing && editing !== "new" ? editing.ruleNumber : ""}`} open={Boolean(editing)} onClose={onClose} width={500} destroyOnHidden>
            {editing ? (
                <Form form={form} key={isNew ? "new" : editing.id} layout="vertical" initialValues={initial} onFinish={save}>
                    <Form.Item name="capability" label="能力" rules={[{ required: true }]}>
                        <Select
                            disabled={!isNew}
                            options={Object.entries(names).map(([value, label]) => ({ value, label }))}
                            onChange={(value: keyof typeof names) => {
                                const isTranscriptionCapability = value === "transcription";
                                const operation = isTranscriptionCapability ? "transcription" : operations[value][0].value;
                                const mode = (value === "video" || isTranscriptionCapability ? "per_second" : capabilityBillingModes[value][0]) as PricingRule["billingMode"];
                                form.setFieldsValue({
                                    model: isTranscriptionCapability ? transcriptionModel || "" : undefined,
                                    operation,
                                    billingMode: mode,
                                    credits: mode === "per_item" || isTranscriptionCapability ? 0 : 1,
                                    unitCredits: mode === "fixed" ? 0 : 1,
                                    charsPerSecond: undefined,
                                    format: isTranscriptionCapability ? "*" : undefined,
                                    useImageConditions: false,
                                    size: undefined,
                                    quality: undefined,
                                    videoTiers: value === "video" ? [] : undefined,
                                });
                            }}
                        />
                    </Form.Item>
                    {isTranscription ? (
                        <>
                            <Form.Item name="model" hidden>
                                <Input />
                            </Form.Item>
                            <Form.Item label="模型">
                                <Input disabled value={displayedTranscriptionModel || "请先在渠道管理中配置 Deepgram 渠道"} />
                            </Form.Item>
                        </>
                    ) : (
                        <Form.Item name="model" label="模型" rules={[{ required: true }]}>
                            <Select disabled={!isNew} options={[{ value: "*", label: "不限模型（该能力默认价）" }, ...models.filter((item) => item.capabilities.includes(capability)).map((item) => ({ value: item.name, label: item.name }))]} />
                        </Form.Item>
                    )}
                    <Form.Item name="operation" label="操作">
                        <Select
                            disabled={!isNew}
                            options={operations[capability]}
                            onChange={(value) => {
                                if (capability === "transcription" && value === "transcription") form.setFieldsValue({ model: transcriptionModel || "", billingMode: "per_second", credits: 0, unitCredits: 1, charsPerSecond: undefined, format: "*" });
                                if (capability === "audio" && value === "generate") form.setFieldsValue({ model: undefined, billingMode: "fixed", credits: 1, unitCredits: 0, charsPerSecond: 5, format: "*" });
                            }}
                        />
                    </Form.Item>
                    {isTranscription ? (
                        <Alert
                            className="mb-4"
                            type="info"
                            showIcon
                            message="Deepgram 转写计费"
                            description="视频反推开启原片口播校准时，会额外按原媒体实际时长扣除这条语音转写费用；转写失败会自动退款。"
                        />
                    ) : null}
                    {capability !== "video" ? <Form.Item name="billingMode" label="计费方式" extra={isTranscription ? "上传媒体时按完整秒向上取整预扣；转写失败会自动退款。" : undefined}>
                        <Select
                            disabled={capability === "image" || isTranscription}
                            options={billingModes.filter((item) => (isTranscription ? ["per_second"] : capabilityBillingModes[capability]).includes(item.value))}
                            onChange={(value) => {
                                if (capability === "audio" && operation === "generate" && value === "per_second") form.setFieldsValue({ credits: 0, charsPerSecond: form.getFieldValue("charsPerSecond") || 5 });
                            }}
                        />
                    </Form.Item> : null}
                    {capability !== "video" ? <Space className="w-full" align="start" wrap>
                        {billingMode !== "per_item" && !isTranscription && !isAudioPerSecond ? (
                            <Form.Item name="credits" label={billingMode === "fixed" ? "每次请求点数" : "基础点数"} rules={[{ required: true, type: "number", min: 0, message: "请填写有效点数" }]}>
                                <InputNumber min={0} precision={1} step={0.1} />
                            </Form.Item>
                        ) : null}
                        {billingMode !== "fixed" ? (
                            <Form.Item
                                name="unitCredits"
                                label={billingMode === "per_item" ? "每张点数" : billingMode === "per_second" ? "每秒点数" : billingMode === "per_1k_chars" ? "每千字符点数" : "每千输入 Token 点数（估算）"}
                                rules={[{ required: true, type: "number", min: 0.1, message: "单位点数至少为 0.1" }]}
                            >
                                <InputNumber min={0.1} precision={1} step={0.1} />
                            </Form.Item>
                        ) : null}
                        {isAudioPerSecond ? (
                            <Form.Item name="charsPerSecond" label="每秒字符数" extra="预估时长 = 输入字符数 ÷ 每秒字符数，向上取整后按每秒点数预扣。" rules={[{ required: true, type: "number", min: 1, max: 100, message: "每秒字符数需为 1-100 的整数" }]}>
                                <InputNumber min={1} max={100} precision={0} step={1} />
                            </Form.Item>
                        ) : null}
                    </Space> : null}
                    {capability === "image" ? (
                        <>
                            <Form.Item name="useImageConditions" label="按规格细分价格" valuePropName="checked">
                                <Switch
                                    onChange={(checked) => {
                                        if (!checked) form.setFieldsValue({ size: undefined, quality: undefined });
                                    }}
                                />
                            </Form.Item>
                            {useImageConditions ? (
                                <Space>
                                    <Form.Item name="size" label="尺寸">
                                        <Input placeholder="留空表示不限尺寸" />
                                    </Form.Item>
                                    <Form.Item name="quality" label="清晰度">
                                        <Select allowClear placeholder="不限清晰度" options={["low", "medium", "high"].map((value) => ({ value, label: value }))} />
                                    </Form.Item>
                                </Space>
                            ) : null}
                        </>
                    ) : null}
                    {capability === "video" ? (
                        <>
                            <Form.Item name="unitCredits" label="默认每秒点数" rules={[{ required: true, type: "number", min: 0.1, message: "默认每秒点数至少为 0.1" }]}>
                                <InputNumber min={0.1} precision={1} step={0.1} />
                            </Form.Item>
                            <Form.List name="videoTiers">
                                {(fields, { add, remove }, { errors }) => (
                                    <div className="mb-5 border-y border-black/10 py-4 dark:border-white/10">
                                        <div className="mb-3 flex items-center justify-between gap-3">
                                            <div>
                                                <div className="text-sm font-medium">分辨率单价（可选）</div>
                                                <div className="mt-1 text-xs text-stone-500">不添加时所有分辨率使用默认每秒点数；添加后，匹配的分辨率使用对应每秒点数。</div>
                                            </div>
                                            <Button type="text" icon={<Plus className="size-4" />} title="添加分辨率单价" onClick={() => add({ credits: 1 })} />
                                        </div>
                                        <div className="space-y-2">
                                            <div className="grid grid-cols-[minmax(0,1fr)_120px_28px] gap-2 px-1 text-xs text-stone-500">
                                                <span>分辨率</span><span>每秒点数</span><span />
                                            </div>
                                            {fields.map((field) => (
                                                <div key={field.key} className="grid grid-cols-[minmax(0,1fr)_120px_28px] items-start gap-2">
                                                    <Form.Item name={[field.name, "resolution"]} rules={[{ required: true, message: "请填写分辨率" }]} className="!mb-0"><Input placeholder="例如 720p" /></Form.Item>
                                                    <Form.Item name={[field.name, "credits"]} rules={[{ required: true, type: "number", min: 0.1, message: "每秒点数至少为 0.1" }]} className="!mb-0"><InputNumber min={0.1} precision={1} step={0.1} placeholder="点/秒" className="!w-full" /></Form.Item>
                                                    <Button danger type="text" icon={<Trash2 className="size-4" />} title="移除分辨率单价" onClick={() => remove(field.name)} />
                                                </div>
                                            ))}
                                        </div>
                                        <Form.ErrorList errors={errors} />
                                    </div>
                                )}
                            </Form.List>
                            <Space>
                                <Form.Item name="ratio" label="比例">
                                    <Input allowClear placeholder="不限比例" />
                                </Form.Item>
                                <Form.Item name="generateAudio" label="包含音频" valuePropName="checked">
                                    <Switch />
                                </Form.Item>
                            </Space>
                        </>
                    ) : null}
                    <Form.Item name="priority" label="优先级" extra="多条规则都符合时，数值较高的规则优先。">
                        <InputNumber min={0} max={1000} precision={0} />
                    </Form.Item>
                    {capability === "audio" || capability === "transcription" ? (
                        <Form.Item name="format" label="格式">
                            <Select options={[{ value: "*", label: "不限格式" }, ...["mp3", "wav", "opus", "aac"].map((value) => ({ value, label: value }))]} />
                        </Form.Item>
                    ) : null}
                    {capability === "text" ? (
                        <Form.Item name="tokenTier" label="Token 档位">
                            <Select
                                allowClear
                                options={[
                                    { value: "fixed", label: "固定" },
                                    { value: "input_estimate", label: "输入 Token 估算" },
                                ]}
                            />
                        </Form.Item>
                    ) : null}
                    <Form.Item name="enabled" label="启用" valuePropName="checked">
                        <Switch />
                    </Form.Item>
                    <Form.Item name="remark" label="备注">
                        <Input.TextArea rows={3} />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block>
                        保存规则
                    </Button>
                </Form>
            ) : null}
        </Drawer>
    );
}
