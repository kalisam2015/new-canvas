import { useEffect, useState } from "react";
import { Alert, App, Button, Drawer, Form, Input, InputNumber, Select, Space, Switch, Table, Tag } from "antd";
import { BadgeDollarSign, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { createImageFeaturePrice, createPricingRule, deletePricingRule, getImageFeaturePrices, getPlatformModelOptions, getPlatformServiceOptions, updateImageFeaturePrice, updatePricingRule, type ImageFeaturePrice, type PlatformModelOption, type PlatformServiceOption, type PricingRule, type VideoPricingTier } from "@/services/api/billing";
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
const modelBillingCapabilities = Object.entries(names).filter(([value]) => value === "video");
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
    const [imageFeaturePrices, setImageFeaturePrices] = useState<ImageFeaturePrice[]>([]);
    const [editingImageFeature, setEditingImageFeature] = useState<ImageFeaturePrice | null>(null);
    const [addingImageFeature, setAddingImageFeature] = useState(false);
    const [models, setModels] = useState<PlatformModelOption[]>([]);
    const [services, setServices] = useState<PlatformServiceOption[]>([]);
    const [channels, setChannels] = useState<PlatformChannel[]>([]);
    const [editing, setEditing] = useState<PricingRule | "new" | null>(null);
    const [loading, setLoading] = useState(false);
    const load = async () => {
        setLoading(true);
        try {
            const [imagePrices, modelItems, serviceItems, channelItems] = await Promise.all([getImageFeaturePrices(), getPlatformModelOptions(), getPlatformServiceOptions(), getAdminChannels()]);
            setItems([]);
            setImageFeaturePrices(imagePrices);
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
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setAddingImageFeature(true)}>
                            新增规则
                        </Button>
                    </Space>
                </div>
                <section className="mb-8">
                    <div className="mb-3 flex items-end justify-between gap-4">
                        <div>
                            <h2 className="text-base font-semibold">生图功能价格</h2>
                            <p className="mt-1 text-sm text-stone-500">用户按最终成功结果计费；功能内部的模型调用与渠道路由不在这里配置。</p>
                        </div>
                    </div>
                    <Table<ImageFeaturePrice>
                        rowKey="featureCode"
                        size="small"
                        pagination={false}
                        dataSource={imageFeaturePrices.filter((item) => item.featureCode.startsWith("image."))}
                        columns={[
                            { title: "功能", dataIndex: "name" },
                            { title: "单价", render: (_, item) => `${item.unitCredits} 点 / 成功${item.featureCode === "image.detail" ? "套" : "张"}` },
                            { title: "状态", dataIndex: "enabled", render: (enabled) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag> },
                            { title: "备注", dataIndex: "remark", ellipsis: true },
                            { title: "操作", width: 72, render: (_, item) => <Button type="text" icon={<Pencil className="size-4" />} title="编辑功能价格" onClick={() => setEditingImageFeature(item)} /> },
                        ]}
                    />
                </section>
                <section>
                    <div className="hidden">
                        <h2 className="text-base font-semibold">其他模型计费规则</h2>
                        <p className="mt-1 text-sm text-stone-500">用于文本、视频、音频、转写和视频理解；图片能力已统一改为按生图功能计费。</p>
                    </div>
                <div className="mb-3">
                    <h2 className="text-base font-semibold">生视频价格</h2>
                    <p className="mt-1 text-sm text-stone-500">按视频功能的实际用量计费，内部模型与渠道不影响用户价格。</p>
                </div>
                <Table<ImageFeaturePrice>
                    rowKey="featureCode"
                    size="small"
                    loading={loading}
                    pagination={false}
                    dataSource={imageFeaturePrices.filter((item) => item.featureCode.startsWith("video."))}
                    columns={[
                        { title: "功能", dataIndex: "name" },
                        { title: "口播校准", render: (_, item) => item.name === "反推视频分镜" ? (item.deepgramEnabled ? "启用口播校准" : "不启用") : "—" },
                        { title: "计费方式", render: (_, item) => item.billingMode === "per_second" ? "按视频时长" : "按次" },
                        { title: "单价", render: (_, item) => `${item.unitCredits} 点 / ${item.billingMode === "per_second" ? "秒" : "次"}` },
                        { title: "状态", dataIndex: "enabled", render: (enabled) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag> },
                        { title: "备注", dataIndex: "remark", ellipsis: true },
                        { title: "操作", width: 72, render: (_, item) => <Button type="text" icon={<Pencil className="size-4" />} title="编辑视频价格" onClick={() => setEditingImageFeature(item)} /> },
                    ]}
                />
                <section className="mt-8">
                    <div className="mb-3">
                        <h2 className="text-base font-semibold">文本功能价格</h2>
                        <p className="mt-1 text-sm text-stone-500">仅对用户可直接使用的文本功能收费；详情图等功能内部的文本步骤不单独收费。</p>
                    </div>
                    <Table<ImageFeaturePrice>
                        rowKey="featureCode"
                        size="small"
                        pagination={false}
                        dataSource={imageFeaturePrices.filter((item) => item.featureCode.startsWith("text."))}
                        columns={[
                            { title: "功能", dataIndex: "name" },
                            { title: "单价", render: (_, item) => `${item.unitCredits} 点 / 次` },
                            { title: "状态", dataIndex: "enabled", render: (enabled) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag> },
                            { title: "备注", dataIndex: "remark", ellipsis: true },
                            { title: "操作", width: 72, render: (_, item) => <Button type="text" icon={<Pencil className="size-4" />} title="编辑文本功能价格" onClick={() => setEditingImageFeature(item)} /> },
                        ]}
                    />
                </section>
                <section className="mt-8">
                    <div className="mb-3">
                        <h2 className="text-base font-semibold">音频功能价格</h2>
                        <p className="mt-1 text-sm text-stone-500">仅对用户直接发起的音频生成收费；详情图、视频等功能内的辅助步骤不重复收费。</p>
                    </div>
                    <Table<ImageFeaturePrice>
                        rowKey="featureCode"
                        size="small"
                        pagination={false}
                        dataSource={imageFeaturePrices.filter((item) => item.featureCode.startsWith("audio."))}
                        columns={[
                            { title: "功能", dataIndex: "name" },
                            { title: "单价", render: (_, item) => `${item.unitCredits} 点 / 次` },
                            { title: "状态", dataIndex: "enabled", render: (enabled) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag> },
                            { title: "备注", dataIndex: "remark", ellipsis: true },
                            { title: "操作", width: 72, render: (_, item) => <Button type="text" icon={<Pencil className="size-4" />} title="编辑音频功能价格" onClick={() => setEditingImageFeature(item)} /> },
                        ]}
                    />
                </section>
                <Table<PricingRule>
                    className="hidden"
                    rowKey="id"
                    loading={loading}
                    dataSource={items.filter((item) => item.capability === "video")}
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
                </section>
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
            <ImageFeaturePriceDrawer
                key={editingImageFeature?.featureCode || "closed"}
                item={editingImageFeature}
                onClose={() => setEditingImageFeature(null)}
                onSaved={async () => {
                    setEditingImageFeature(null);
                    await load();
                }}
            />
            <FeaturePriceCreateDrawer open={addingImageFeature} onClose={() => setAddingImageFeature(false)} onSaved={async () => { setAddingImageFeature(false); await load(); }} />
        </main>
    );
}

function ImageFeaturePriceDrawer({ item, onClose, onSaved }: { item: ImageFeaturePrice | null; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<Pick<ImageFeaturePrice, "unitCredits" | "enabled" | "remark" | "billingMode" | "deepgramEnabled">>();
    const isVideo = item?.featureCode.startsWith("video.");
    const isAudio = item?.featureCode.startsWith("audio.");
    const isStoryboard = item?.featureCode.startsWith("video.storyboard.");
    const billingMode = Form.useWatch("billingMode", form) || item?.billingMode || "fixed";
    const unitName = item?.featureCode === "image.detail" ? "套" : isVideo && billingMode === "per_second" ? "秒" : isVideo || isAudio || item?.featureCode.startsWith("text.") ? "次" : "张";
    const pricingSummary = isVideo ? `${billingMode === "per_second" ? "按视频时长" : "按次"}计费` : `成功${unitName}才计费`;
    return (
        <Drawer
            open={Boolean(item)}
            title={item ? <div><div className="text-base font-semibold">{item.name}</div><div className="mt-1 text-xs font-normal text-stone-500">{pricingSummary}</div></div> : ""}
            onClose={onClose}
            destroyOnClose
            width={400}
            styles={{ header: { padding: "20px 24px 16px" }, body: { padding: "8px 24px 24px" } }}
        >
            {item ? (
                <Form
                    form={form}
                    layout="vertical"
                    initialValues={{ unitCredits: item.unitCredits, enabled: item.enabled, remark: item.remark, ...(isVideo ? { billingMode: item.billingMode || "fixed" } : {}), ...(isStoryboard ? { deepgramEnabled: item.deepgramEnabled ?? item.featureCode.endsWith("deepgram_on") } : {}) }}
                    onFinish={async (value) => {
                        try {
                            await updateImageFeaturePrice(item.featureCode, value);
                            message.success("功能价格已保存");
                            await onSaved();
                        } catch (error) {
                            message.error(error instanceof Error ? error.message : "保存功能价格失败");
                        }
                    }}
                >
                    <div className="mb-6 grid grid-cols-2 gap-3 rounded-xl border border-stone-200/80 bg-stone-50/80 p-3 text-sm dark:border-stone-800 dark:bg-stone-900/50">
                        <div><div className="text-xs text-stone-500">计费依据</div><div className="mt-1 font-medium">{pricingSummary}</div></div>
                        <div><div className="text-xs text-stone-500">当前价格</div><div className="mt-1 font-medium">{item.unitCredits} 点 / {unitName}</div></div>
                    </div>
                    {isVideo ? <Form.Item name="billingMode" label="计费方式" rules={[{ required: true }]}><Select options={[{ value: "fixed", label: "按次" }, { value: "per_second", label: isStoryboard ? "按原视频时长" : "按生成视频时长" }]} /></Form.Item> : null}
                    {isStoryboard ? <Form.Item label="口播校准"><div className="rounded-lg border border-stone-200 px-3 py-2 text-sm dark:border-stone-800">{item.deepgramEnabled || item.featureCode.endsWith("deepgram_on") ? "启用口播校准" : "不启用口播校准"}</div></Form.Item> : null}
                    <Form.Item name="unitCredits" label="价格" extra={`每${unitName} ${isVideo ? "使用" : "成功"}一次所需点数`} rules={[{ required: true, type: "number", min: 0.1, message: "请输入大于 0 的价格" }]}>
                        <InputNumber min={0.1} precision={1} step={0.1} className="w-full" addonAfter="点" />
                    </Form.Item>
                    <Form.Item name="enabled" label="状态" valuePropName="checked"><Switch checkedChildren="启用" unCheckedChildren="停用" /></Form.Item>
                    <Form.Item name="remark" label="备注（可选）"><Input.TextArea rows={2} maxLength={500} placeholder="仅供管理员识别" /></Form.Item>
                    <Button type="primary" htmlType="submit" block size="large">保存价格</Button>
                </Form>
            ) : null}
        </Drawer>
    );
}

function FeaturePriceCreateDrawer({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<{ type: "image" | "video" | "text" | "audio"; feature: "image.normal" | "image.competitor" | "image.detail" | "text.generate" | "text.reverse_prompt" | "audio.generate" | "video.generate" | "video.storyboard"; deepgramMode?: "off" | "on"; billingMode?: "fixed" | "per_second"; unitCredits: number; enabled: boolean; remark: string }>();
    const featureOptions = [
        { value: "image.normal" as const, label: "普通生图", type: "image" as const },
        { value: "image.competitor" as const, label: "竞品复刻", type: "image" as const },
        { value: "image.detail" as const, label: "详情图生成", type: "image" as const },
        { value: "text.generate" as const, label: "文本生成", type: "text" as const },
        { value: "text.reverse_prompt" as const, label: "反推提示词", type: "text" as const },
        { value: "audio.generate" as const, label: "音频生成", type: "audio" as const },
        { value: "video.generate" as const, label: "视频生成", type: "video" as const },
        { value: "video.storyboard" as const, label: "反推视频分镜", type: "video" as const },
    ];
    const type = Form.useWatch("type", form) || "image";
    const feature = Form.useWatch("feature", form) || "image.normal";
    const isStoryboard = feature === "video.storyboard";
    const billingMode = Form.useWatch("billingMode", form) || "fixed";
    const unitName = feature === "image.detail" ? "套" : type === "video" && billingMode === "per_second" ? "秒" : type === "video" ? "条" : type === "text" || type === "audio" ? "次" : "张";
    const priceLabel = type === "video" ? `每${billingMode === "per_second" ? "秒" : "次"}单价（点）` : `每${unitName}成功结果单价（点）`;
    return (
        <Drawer open={open} title="新增功能价格规则" onClose={onClose} destroyOnClose width={420}>
            <Form form={form} layout="vertical" initialValues={{ type: "image", feature: "image.normal", billingMode: "fixed", deepgramMode: "off", unitCredits: 1, enabled: true }} onFinish={async (value) => {
                try {
                    const feature = featureOptions.find((item) => item.value === value.feature);
                    if (!feature) throw new Error("请选择对应功能");
                    const deepgramEnabled = value.deepgramMode === "on";
                    const featureCode = isStoryboard ? (deepgramEnabled ? "video.storyboard.deepgram_on" : "video.storyboard.deepgram_off") : feature.value;
                    await createImageFeaturePrice({ featureCode, type: feature.type, name: feature.label, unitCredits: value.unitCredits, enabled: value.enabled, remark: value.remark || "", billingMode: value.billingMode, ...(isStoryboard ? { deepgramEnabled } : {}) });
                    message.success("功能价格规则已新增");
                    await onSaved();
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "新增功能价格失败");
                }
            }}>
                <Form.Item name="type" label="计费类别" rules={[{ required: true }]}><Select options={[{ value: "image", label: "生图" }, { value: "video", label: "生视频" }, { value: "text", label: "文本" }, { value: "audio", label: "音频" }]} onChange={(value) => form.setFieldsValue({ feature: value === "image" ? "image.normal" : value === "video" ? "video.generate" : value === "audio" ? "audio.generate" : "text.generate", deepgramMode: "off", billingMode: "fixed" })} /></Form.Item>
                <Form.Item name="feature" label="对应功能" rules={[{ required: true, message: "请选择对应功能" }]}><Select options={featureOptions.filter((item) => item.type === type).map(({ value, label }) => ({ value, label }))} /></Form.Item>
                {type === "video" ? <Form.Item name="billingMode" label="计费方式" rules={[{ required: true }]}><Select options={[{ value: "fixed", label: "按次" }, { value: "per_second", label: isStoryboard ? "按原视频总时长" : "按生成视频时长" }]} /></Form.Item> : null}
                {isStoryboard ? <Form.Item name="deepgramMode" label="口播校准价格条件" rules={[{ required: true }]}><Select options={[{ value: "off", label: "不启用口播校准" }, { value: "on", label: "启用口播校准" }]} /></Form.Item> : null}
                <Form.Item name="unitCredits" label={priceLabel} extra={type === "video" ? undefined : `总价 = 每${unitName}单价 × 最终成功${unitName}数`} rules={[{ required: true, type: "number", min: 0.1, message: "请输入大于 0 的单价" }]}><InputNumber className="w-full" min={0.1} precision={1} step={0.1} /></Form.Item>
                <Form.Item name="enabled" label="启用" valuePropName="checked"><Switch /></Form.Item>
                <Form.Item name="remark" label="备注"><Input.TextArea rows={3} maxLength={500} /></Form.Item>
                <Button type="primary" htmlType="submit" block>新增规则</Button>
            </Form>
        </Drawer>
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
    const capability = Form.useWatch("capability", form) || "video";
    const operation = Form.useWatch("operation", form) || "generate";
    const billingMode = Form.useWatch("billingMode", form) || "per_item";
    const useImageConditions = Form.useWatch("useImageConditions", form) || false;
    const transcriptionService = services.find((item) => item.capability === "transcription" && item.operation === "transcription");
    const transcriptionChannel = channels.find((item) => item.channelType === "deepgram" && item.enabled && item.models.length > 0);
    const transcriptionModel = transcriptionService?.name || (transcriptionChannel ? `deepgram-${transcriptionChannel.models[0]}` : "");
    const isTranscription = capability === "transcription" && operation === "transcription";
    const isAudioPerSecond = capability === "audio" && operation === "generate" && billingMode === "per_second";
    const isNew = editing === "new";
    const currentEditing = !isNew && editing ? editing : null;
    const displayedTranscriptionModel = currentEditing ? currentEditing.model : transcriptionModel;
    const initial = isNew
        ? { capability: "video", operation: "generate", billingMode: "per_second", credits: 0, unitCredits: 1, charsPerSecond: 5, format: "*", priority: 0, enabled: true, useImageConditions: false, videoTiers: [] }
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
        <Drawer title={isNew ? "新增计费规则" : `编辑计费规则 #${currentEditing ? currentEditing.ruleNumber : ""}`} open={Boolean(editing)} onClose={onClose} width={500} destroyOnHidden>
            {editing ? (
                <Form form={form} key={isNew ? "new" : editing.id} layout="vertical" initialValues={initial} onFinish={save}>
                    <Form.Item name="capability" label="能力" rules={[{ required: true }]}>
                        <Select
                            disabled={!isNew}
                            options={modelBillingCapabilities.map(([value, label]) => ({ value, label }))}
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
