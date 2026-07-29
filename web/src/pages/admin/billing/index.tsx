import { useEffect, useState } from "react";
import { App, Button, Drawer, Form, Input, InputNumber, Select, Space, Switch, Table, Tag } from "antd";
import { BadgeDollarSign, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { createPricingRule, deletePricingRule, getPlatformModelOptions, getPricingRules, updatePricingRule, type PlatformModelOption, type PricingRule, type VideoPricingTier } from "@/services/api/billing";

const names = { image: "生图", video: "生视频", audio: "生音频", text: "文本生成" };
const operations = {
    image: [
        { value: "generate", label: "文生图" },
        { value: "edit", label: "图生图（编辑）" },
    ],
    video: [{ value: "generate", label: "生成视频" }],
    audio: [{ value: "generate", label: "生成音频" }],
    text: [{ value: "generate", label: "生成文本" }],
};
const billingModes = [
    { value: "fixed", label: "固定点数/请求" },
    { value: "per_item", label: "按图片张数" },
    { value: "per_second", label: "按秒" },
    { value: "per_1k_chars", label: "每千字符" },
    { value: "per_1k_tokens", label: "每千输入 Token（估算）" },
];
const capabilityBillingModes = { image: ["per_item"], video: ["fixed", "per_second"], audio: ["fixed", "per_1k_chars"], text: ["fixed", "per_1k_chars", "per_1k_tokens"] };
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
    videoTiers?: Array<{ duration?: number; resolution?: string; credits?: number }>;
};

export default function AdminBillingPage() {
    const { message, modal } = App.useApp();
    const [items, setItems] = useState<PricingRule[]>([]);
    const [models, setModels] = useState<PlatformModelOption[]>([]);
    const [editing, setEditing] = useState<PricingRule | "new" | null>(null);
    const [loading, setLoading] = useState(false);
    const load = async () => {
        setLoading(true);
        try {
            const [rules, modelItems] = await Promise.all([getPricingRules(), getPlatformModelOptions()]);
            setItems(rules);
            setModels(modelItems);
        } catch (e) {
            message.error(e instanceof Error ? e.message : "计费规则读取失败");
        } finally {
            setLoading(false);
        }
    };
    const remove = (rule: PricingRule) =>
        modal.confirm({
            title: `删除「${rule.model === "*" ? "不限模型" : rule.model}」计费规则？`,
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
            title: `${rule.enabled ? "停用" : "启用"}“${rule.model === "*" ? "不限模型" : rule.model}”计费规则？`,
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
                        { title: "能力", dataIndex: "capability", render: (v) => names[v as keyof typeof names] },
                        { title: "模型", dataIndex: "model", render: (value) => (value === "*" ? "不限模型" : value) },
                        { title: "操作", dataIndex: "operation", render: (value, rule) => operationLabel(rule.capability, value) },
                        { title: "优先级", dataIndex: "priority", width: 80 },
                        { title: "计费方式", dataIndex: "billingMode", render: (v) => billingModes.find((i) => i.value === v)?.label || v },
                        { title: "价格", render: (_, r) => pricingLabel(r) },
                        {
                            title: "条件",
                            dataIndex: "conditions",
                            render: (v) => pricingConditions(v),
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
    if (Array.isArray(rule.conditions.videoTiers)) return `${rule.conditions.videoTiers.length} 组组合价`;
    if (rule.billingMode === "per_item") return `${rule.unitCredits} 点/张`;
    if (rule.billingMode === "per_second") return `${rule.credits} + ${rule.unitCredits} 点/秒`;
    if (rule.billingMode === "per_1k_chars") return `${rule.credits} + ${rule.unitCredits} 点/千字符`;
    if (rule.billingMode === "per_1k_tokens") return `${rule.credits} + ${rule.unitCredits} 点/千输入 Token（估算）`;
    return `${rule.credits} 点/请求`;
}

function pricingConditions(conditions: PricingRule["conditions"]) {
    const tiers: VideoPricingTier[] = Array.isArray(conditions.videoTiers) ? conditions.videoTiers : [];
    return (
        <Space size={[4, 4]} wrap>
            {tiers.map((tier, index) => (
                <Tag key={`${String(tier.duration)}-${String(tier.resolution)}-${index}`} color="blue">
                    {tier.duration || "不限"} 秒 / {tier.resolution || "不限"}：{tier.credits} 点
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
    return ({ size: "尺寸", quality: "清晰度", duration: "时长", resolution: "分辨率", ratio: "比例", generateAudio: "包含音频", format: "格式", tokenTier: "Token 档位" } as Record<string, string>)[key] || key;
}

function RuleDrawer({ editing, models, onClose, onSaved }: { editing: PricingRule | "new" | null; models: PlatformModelOption[]; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<Values>();
    const capability = Form.useWatch("capability", form) || "image";
    const billingMode = Form.useWatch("billingMode", form) || "per_item";
    const useImageConditions = Form.useWatch("useImageConditions", form) || false;
    const isNew = editing === "new";
    const initial = isNew
        ? { capability: "image", operation: "generate", billingMode: "per_item", credits: 0, unitCredits: 1, priority: 0, enabled: true, useImageConditions: false, videoTiers: [{ credits: 1 }] }
        : editing
          ? {
                ...editing,
                ...(editing.capability === "image" ? { billingMode: "per_item", credits: 0, useImageConditions: Boolean(editing.conditions.size || editing.conditions.quality) } : {}),
                ...editing.conditions,
                ...(editing.capability === "video" && !Array.isArray(editing.conditions.videoTiers) ? { videoTiers: [{ duration: editing.conditions.duration as number | undefined, resolution: editing.conditions.resolution as string | undefined, credits: editing.credits }] } : {}),
            }
          : undefined;
    const save = async (v: Values) => {
        const conditionKeys = v.capability === "image" ? (v.useImageConditions ? ["size", "quality"] : []) : v.capability === "video" ? ["ratio", "generateAudio"] : v.capability === "audio" ? ["format"] : ["tokenTier"];
        const conditions: PricingRule["conditions"] = Object.fromEntries(conditionKeys.map((k) => [k, v[k as keyof Values]]).filter(([, value]) => value !== undefined && value !== ""));
        if (v.capability === "video") conditions.videoTiers = (v.videoTiers || []).map((tier) => ({ duration: tier.duration || undefined, resolution: tier.resolution?.trim() || undefined, credits: tier.credits || 0 }));
        const mode = v.capability === "image" ? "per_item" : v.capability === "video" ? "fixed" : v.billingMode;
        const credits = mode === "per_item" ? 0 : v.capability === "video" ? 1 : v.credits || 0;
        const unitCredits = mode === "fixed" ? 0 : v.unitCredits || 0;
        try {
            if (isNew) await createPricingRule({ capability: v.capability, model: v.model, operation: v.operation, billingMode: mode, credits, unitCredits, priority: v.priority || 0, conditions, enabled: v.enabled, remark: v.remark || "" });
            else if (editing) await updatePricingRule(editing.id, { billingMode: mode, credits, unitCredits, priority: v.priority || 0, conditions, enabled: v.enabled, remark: v.remark || "" });
            await onSaved();
        } catch (e) {
            message.error(e instanceof Error ? e.message : "保存失败");
        }
    };
    return (
        <Drawer title={isNew ? "新增计费规则" : "编辑计费规则"} open={Boolean(editing)} onClose={onClose} width={500} destroyOnHidden>
            {editing ? (
                <Form form={form} key={isNew ? "new" : editing.id} layout="vertical" initialValues={initial} onFinish={save}>
                    <Form.Item name="capability" label="能力" rules={[{ required: true }]}>
                        <Select
                            disabled={!isNew}
                            options={Object.entries(names).map(([value, label]) => ({ value, label }))}
                            onChange={(value: keyof typeof names) => {
                                const mode = capabilityBillingModes[value][0] as PricingRule["billingMode"];
                                form.setFieldsValue({
                                    model: undefined,
                                    operation: "generate",
                                    billingMode: mode,
                                    credits: mode === "per_item" ? 0 : 1,
                                    unitCredits: mode === "fixed" ? 0 : 1,
                                    useImageConditions: false,
                                    size: undefined,
                                    quality: undefined,
                                    videoTiers: value === "video" ? [{ credits: 1 }] : undefined,
                                });
                            }}
                        />
                    </Form.Item>
                    <Form.Item name="model" label="模型" rules={[{ required: true }]}>
                        <Select disabled={!isNew} options={[{ value: "*", label: "不限模型（该能力默认价）" }, ...models.filter((item) => item.capabilities.includes(capability)).map((item) => ({ value: item.name, label: item.name }))]} />
                    </Form.Item>
                    <Form.Item name="operation" label="操作">
                        <Select disabled={!isNew} options={operations[capability]} />
                    </Form.Item>
                    {capability !== "video" ? <Form.Item name="billingMode" label="计费方式">
                        <Select disabled={capability === "image"} options={billingModes.filter((item) => capabilityBillingModes[capability].includes(item.value))} />
                    </Form.Item> : null}
                    {capability !== "video" ? <Space className="w-full" align="start">
                        {billingMode !== "per_item" ? (
                            <Form.Item name="credits" label={billingMode === "fixed" ? "每次请求点数" : "基础点数"} rules={[{ required: true }]}>
                                <InputNumber min={0} precision={0} />
                            </Form.Item>
                        ) : null}
                        {billingMode !== "fixed" ? (
                            <Form.Item
                                name="unitCredits"
                                label={billingMode === "per_item" ? "每张点数" : billingMode === "per_second" ? "每秒点数" : billingMode === "per_1k_chars" ? "每千字符点数" : "每千输入 Token 点数（估算）"}
                                rules={[{ required: true }]}
                            >
                                <InputNumber min={1} precision={0} />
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
                            <Form.List name="videoTiers" rules={[{ validator: async (_, tiers) => { if (!tiers?.length) throw new Error("请至少添加一组视频价格"); } }]}>
                                {(fields, { add, remove }, { errors }) => (
                                    <div className="mb-5 border-y border-black/10 py-4 dark:border-white/10">
                                        <div className="mb-3 flex items-center justify-between gap-3">
                                            <div>
                                                <div className="text-sm font-medium">视频价格组合</div>
                                                <div className="mt-1 text-xs text-stone-500">时长或分辨率留空表示不限，匹配时优先使用更具体的组合。</div>
                                            </div>
                                            <Button type="text" icon={<Plus className="size-4" />} title="添加价格组合" onClick={() => add({ credits: 1 })} />
                                        </div>
                                        <div className="space-y-2">
                                            <div className="grid grid-cols-[96px_minmax(0,1fr)_92px_28px] gap-2 px-1 text-xs text-stone-500">
                                                <span>时长（秒）</span><span>分辨率</span><span>价格（点）</span><span />
                                            </div>
                                            {fields.map((field) => (
                                                <div key={field.key} className="grid grid-cols-[96px_minmax(0,1fr)_92px_28px] items-start gap-2">
                                                    <Form.Item name={[field.name, "duration"]} className="!mb-0"><InputNumber min={1} placeholder="时长" className="!w-full" /></Form.Item>
                                                    <Form.Item name={[field.name, "resolution"]} className="!mb-0"><Input placeholder="分辨率不限" /></Form.Item>
                                                    <Form.Item name={[field.name, "credits"]} rules={[{ required: true, message: "请填点数" }]} className="!mb-0"><InputNumber min={1} precision={0} placeholder="点数" className="!w-full" /></Form.Item>
                                                    <Button danger type="text" icon={<Trash2 className="size-4" />} title="移除此价格组合" disabled={fields.length === 1} onClick={() => remove(field.name)} />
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
                    {capability === "audio" ? (
                        <Form.Item name="format" label="格式">
                            <Select allowClear options={["mp3", "wav", "opus", "aac"].map((value) => ({ value, label: value }))} />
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
