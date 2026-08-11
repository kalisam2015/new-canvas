import { useEffect, useRef, useState } from "react";
import { App, Button, Drawer, Empty, Form, Input, Modal, Select, Space, Switch, Table, Tag } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Library, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";

import {
    createAdminPromptSource,
    deleteAdminPromptSource,
    getAdminPromptSourcePrompts,
    getAdminPromptSources,
    refreshAdminPromptSource,
    refreshAllAdminPromptSources,
    updateAdminPromptSource,
    type PromptSourceInput,
} from "@/services/api/admin-prompt-sources";
import { ApiError } from "@/services/api/client";
import type { Prompt, PromptSource, PromptSourceRefreshSummary } from "@/services/api/prompts";
import { PROMPT_SOURCE_INTERVAL_OPTIONS, usePromptSourceStore } from "@/stores/use-prompt-source-store";

const emptySource: PromptSourceInput = { name: "", url: "", homepage: "", enabled: true };

type LastRefreshSummary = {
    pulledAt: string;
    successCount: number;
    failureCount: number;
    total: number;
    failedSources: { index: number; name: string; error: string }[];
};

export default function AdminPromptsPage() {
    const { message, modal } = App.useApp();
    const queryClient = useQueryClient();
    const [sources, setSources] = useState<PromptSource[]>([]);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [refreshingId, setRefreshingId] = useState("");
    const [refreshingAll, setRefreshingAll] = useState(false);
    const refreshingAllRef = useRef(false);
    const [now, setNow] = useState(Date.now());
    const [lastRefreshSummary, setLastRefreshSummary] = useState<LastRefreshSummary | null>(null);
    const [editing, setEditing] = useState<PromptSource | "new" | null>(null);
    const [viewing, setViewing] = useState<PromptSource | null>(null);
    const schedule = usePromptSourceStore((state) => state.schedule);
    const updateSchedule = usePromptSourceStore((state) => state.updateSchedule);

    const load = async () => {
        setLoading(true);
        try {
            const items = await getAdminPromptSources();
            setSources(items);
            return items;
        } catch (error) {
            message.error(promptSourceErrorMessage(error, "提示词来源读取失败"));
            return [];
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);

    const reloadAfterSourceChanged = async () => {
        const items = await load();
        queryClient.setQueryData(["prompt-sources"], items.filter((source) => source.enabled && source.visibleToUsers));
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["prompts"] }),
            queryClient.invalidateQueries({ queryKey: ["side-panel-prompts"] }),
        ]);
    };

    const refreshOne = async (source: PromptSource) => {
        setRefreshingId(source.id);
        try {
            const result = await refreshAdminPromptSource(source.id);
            message.success(`「${source.name}」已拉取 ${result.count} 条`);
            await reloadAfterSourceChanged();
        } catch (error) {
            message.error(promptSourceErrorMessage(error, "提示词来源拉取失败"));
            await reloadAfterSourceChanged();
        } finally {
            setRefreshingId("");
        }
    };

    const rememberRefreshSummary = (result: PromptSourceRefreshSummary) => {
        setLastRefreshSummary({
            pulledAt: new Date().toISOString(),
            successCount: result.successCount,
            failureCount: result.failureCount,
            total: result.total,
            failedSources: result.results
                .map((item, index) => ({ item, index }))
                .filter(({ item }) => !item.success)
                .map(({ item, index }) => ({ index: index + 1, name: item.sourceName || item.sourceId, error: item.lastError || "拉取失败" })),
        });
    };

    const refreshAll = async (silent = false) => {
        if (refreshingAllRef.current) return;
        refreshingAllRef.current = true;
        setRefreshingAll(true);
        try {
            const result = await refreshAllAdminPromptSources();
            rememberRefreshSummary(result);
            if (result.successCount > 0) updateSchedule("lastFetchedAt", new Date().toISOString());
            if (!silent) {
                if (!result.results.length) message.info("没有已启用的来源需要拉取");
                else if (result.successCount === 0) message.warning(`拉取完成：0 个成功，${result.failureCount} 个失败`);
                else if (result.failureCount) message.warning(`拉取完成：${result.successCount} 个成功，${result.failureCount} 个失败`);
                else message.success(`已拉取 ${result.successCount} 个来源，共 ${result.total} 条`);
            }
            await reloadAfterSourceChanged();
        } catch (error) {
            if (!silent) message.error(promptSourceErrorMessage(error, "全部拉取失败"));
        } finally {
            refreshingAllRef.current = false;
            setRefreshingAll(false);
        }
    };

    useEffect(() => {
        if (!schedule.intervalMinutes) return;
        const tick = () => {
            setNow(Date.now());
            const currentSchedule = usePromptSourceStore.getState().schedule;
            if (!currentSchedule.intervalMinutes || refreshingAllRef.current) return;
            const lastFetchedAt = currentSchedule.lastFetchedAt ? new Date(currentSchedule.lastFetchedAt).getTime() : 0;
            if (!lastFetchedAt || Date.now() - lastFetchedAt >= currentSchedule.intervalMinutes * 60_000) void refreshAll(true);
        };
        tick();
        const timer = window.setInterval(tick, 60_000);
        return () => window.clearInterval(timer);
    }, [schedule.intervalMinutes]);

    const nextPullAt = schedule.intervalMinutes && schedule.lastFetchedAt ? new Date(new Date(schedule.lastFetchedAt).getTime() + schedule.intervalMinutes * 60_000) : null;
    const nextPullDue = Boolean(nextPullAt && !Number.isNaN(nextPullAt.getTime()) && now >= nextPullAt.getTime());
    const nextPullText = nextPullAt && !Number.isNaN(nextPullAt.getTime()) ? (nextPullDue ? "已到期，等待自动拉取" : `下次拉取 ${formatTime(nextPullAt.toISOString())}`) : schedule.intervalMinutes ? "即将自动拉取" : "定时已关闭";

    const remove = (source: PromptSource) => {
        modal.confirm({
            title: `删除「${source.name}」？`,
            content: "删除后该来源和服务器缓存的提示词都会移除，已经加入用户资产的内容不受影响。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                await deleteAdminPromptSource(source.id);
                message.success("提示词来源已删除");
                await reloadAfterSourceChanged();
            },
        });
    };

    const toggle = async (source: PromptSource, checked: boolean) => {
        try {
            await updateAdminPromptSource(source.id, { enabled: checked });
            message.success("提示词来源已保存");
            await reloadAfterSourceChanged();
        } catch (error) {
            message.error(promptSourceErrorMessage(error, "提示词来源保存失败"));
        }
    };

    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-7xl">
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><Library className="size-4" /> 管理后台</div>
                        <h1 className="text-2xl font-semibold">提示词管理</h1>
                        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">管理员统一维护提示词来源和服务器缓存；启用后会开放给用户。</p>
                    </div>
                    <Space wrap>
                        <Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void load()}>刷新</Button>
                        <Button icon={<RefreshCw className="size-4" />} loading={refreshingAll} onClick={() => void refreshAll()}>全部更新</Button>
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>新增来源</Button>
                    </Space>
                </div>

                <Table<PromptSource>
                    rowKey="id"
                    loading={loading}
                    dataSource={sources}
                    scroll={{ x: 980 }}
                    pagination={{ pageSize: 20, showSizeChanger: false }}
                    columns={[
                        { title: "来源", key: "name", width: 260, render: (_, item) => <div className="min-w-0"><div className="flex items-center gap-2 font-medium">{item.name}{item.builtIn ? <Tag className="m-0 text-[10px]">内置</Tag> : null}</div><a className="mt-1 block truncate text-xs text-stone-500 hover:underline" href={item.homepage || item.url} target="_blank" rel="noreferrer">{item.homepage || item.url}</a></div> },
                        { title: "启用", dataIndex: "enabled", width: 100, render: (value, item) => <Switch size="small" checked={value} onChange={(checked) => void toggle(item, checked)} /> },
                        { title: "数量", dataIndex: "itemCount", width: 90, render: (value) => `${value || 0} 条` },
                        { title: "状态", key: "status", width: 180, render: (_, item) => item.lastError ? <Tag color="error" title={item.lastError}>失败</Tag> : item.lastSuccessAt ? <Tag color="success">正常</Tag> : <Tag>未同步</Tag> },
                        { title: "上次成功", dataIndex: "lastSuccessAt", width: 170, render: formatTime },
                        { title: "排序", dataIndex: "sortOrder", width: 80 },
                        { title: "操作", key: "actions", fixed: "right", width: 290, render: (_, item) => <Space size={4} wrap><Button size="small" icon={<Eye className="size-3.5" />} onClick={() => setViewing(item)}>查看内容</Button><Button size="small" icon={<RefreshCw className="size-3.5" />} loading={refreshingId === item.id} onClick={() => void refreshOne(item)}>立即拉取</Button><Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(item)}>编辑</Button><Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => remove(item)}>删除</Button></Space> },
                    ]}
                />
                <section className="mt-5 rounded-xl border border-stone-200 bg-white/40 p-4 dark:border-stone-800 dark:bg-stone-950/30">
                    <div className="mb-3 text-sm font-semibold">定时拉取</div>
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-stone-500">拉取周期</span>
                            <Select size="small" className="w-36" value={schedule.intervalMinutes} options={PROMPT_SOURCE_INTERVAL_OPTIONS} onChange={(value) => updateSchedule("intervalMinutes", value)} />
                        </div>
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={refreshingAll} onClick={() => void refreshAll()}>
                            全部立即拉取
                        </Button>
                        <span className="text-xs text-stone-500">{schedule.lastFetchedAt ? `上次拉取 ${formatTime(schedule.lastFetchedAt)}` : "尚未定时拉取"}</span>
                        <span className="text-xs text-stone-500">{nextPullText}</span>
                    {lastRefreshSummary ? (
                        <div className="mt-3 rounded-lg border border-stone-200/70 bg-white/30 px-3 py-2 text-xs text-stone-600 dark:border-stone-800 dark:bg-black/10 dark:text-stone-400">
                            <div className="flex flex-wrap items-center gap-2">
                                <span>最近拉取 {formatTime(lastRefreshSummary.pulledAt)}</span>
                                <Tag color="success" className="m-0">成功 {lastRefreshSummary.successCount}</Tag>
                                <Tag color={lastRefreshSummary.failureCount ? "error" : "default"} className="m-0">失败 {lastRefreshSummary.failureCount}</Tag>
                                <span>共 {lastRefreshSummary.total} 条</span>
                            </div>
                            {lastRefreshSummary.failedSources.length ? (
                                <div className="mt-2 space-y-1 text-red-500">
                                    {lastRefreshSummary.failedSources.map((item) => (
                                        <div key={`${item.index}-${item.name}`}>{item.index}. {item.name}：{item.error}</div>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    </div>
                    <div className="mt-2 text-xs text-stone-500">开启周期后，当前后台页面打开期间会每分钟检查一次；到期后自动拉取所有启用的来源。</div>
                </section>
            </div>
            <PromptSourceDrawer source={editing} saving={saving} onSaving={setSaving} onSaved={reloadAfterSourceChanged} onClose={() => setEditing(null)} />
            <PromptSourceContentModal source={viewing} onClose={() => setViewing(null)} />
        </main>
    );
}

function PromptSourceDrawer({ source, saving, onSaving, onSaved, onClose }: { source: PromptSource | "new" | null; saving: boolean; onSaving: (value: boolean) => void; onSaved: () => Promise<void>; onClose: () => void }) {
    const { message } = App.useApp();
    const [form] = Form.useForm<PromptSourceInput>();
    const open = Boolean(source);

    useEffect(() => {
        if (!source) return;
        form.setFieldsValue(source === "new" ? emptySource : { name: source.name, url: source.url, homepage: source.homepage, enabled: source.enabled });
    }, [form, source]);

    const save = async (values: PromptSourceInput) => {
        onSaving(true);
        try {
            if (source === "new") await createAdminPromptSource(values);
            else if (source) await updateAdminPromptSource(source.id, values);
            message.success("提示词来源已保存");
            onClose();
            await onSaved();
        } catch (error) {
            message.error(promptSourceErrorMessage(error, "提示词来源保存失败"));
        } finally {
            onSaving(false);
        }
    };

    return (
        <Drawer title={source === "new" ? "新增提示词来源" : "编辑提示词来源"} open={open} width={560} onClose={onClose} destroyOnHidden>
            <Form form={form} layout="vertical" requiredMark={false} onFinish={save}>
                <Form.Item label="来源名称" name="name" rules={[{ required: true, message: "请输入来源名称" }]}><Input placeholder="用于分类展示" /></Form.Item>
                <Form.Item label="JSON URL" name="url" rules={[{ required: true, message: "请输入 JSON URL" }]}><Input placeholder="https://example.com/prompts.json" /></Form.Item>
                <Form.Item label="来源主页" name="homepage"><Input placeholder="https://example.com" /></Form.Item>
                <Form.Item label="启用来源" name="enabled" valuePropName="checked" extra="启用后会开放给用户；关闭后用户端不再显示该来源。"><Switch /></Form.Item>
                <Space className="w-full" direction="vertical">
                    <Button type="primary" htmlType="submit" block loading={saving}>保存</Button>
                    <Button block onClick={onClose}>取消</Button>
                </Space>
            </Form>
        </Drawer>
    );
}

function PromptSourceContentModal({ source, onClose }: { source: PromptSource | null; onClose: () => void }) {
    const { message } = App.useApp();
    const [items, setItems] = useState<Prompt[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!source) return setItems([]);
        setLoading(true);
        void getAdminPromptSourcePrompts(source.id).then(setItems).catch((error) => message.error(promptSourceErrorMessage(error, "提示词内容读取失败"))).finally(() => setLoading(false));
    }, [message, source]);

    return (
        <Modal open={Boolean(source)} onCancel={onClose} width={980} footer={null} title={<div><div className="text-base font-semibold">{source?.name || ""} · 提示词内容</div><div className="mt-0.5 text-xs font-normal text-stone-500">服务器缓存 {items.length} 条</div></div>}>
            <Table<Prompt>
                rowKey="id"
                size="small"
                loading={loading}
                dataSource={items}
                pagination={{ pageSize: 10, showSizeChanger: false, size: "small" }}
                scroll={{ y: "56vh" }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无提示词，请先立即拉取" /> }}
                columns={[
                    { title: "标题", dataIndex: "title", width: 220, render: (title: string, item) => <div><div className="font-medium">{title}</div><div className="mt-0.5 line-clamp-2 text-xs text-stone-500">{item.prompt}</div></div> },
                    { title: "标签", dataIndex: "tags", width: 220, render: (tags: string[]) => <div className="flex flex-wrap gap-1">{tags.slice(0, 5).map((tag) => <Tag key={tag} className="m-0">{tag}</Tag>)}</div> },
                    { title: "封面", dataIndex: "coverUrl", width: 80, render: (coverUrl: string) => coverUrl ? <img src={coverUrl} alt="" className="size-12 rounded object-cover" /> : <div className="size-12 rounded bg-stone-100 dark:bg-stone-800" /> },
                ]}
            />
        </Modal>
    );
}

function promptSourceErrorMessage(error: unknown, fallback: string) {
    if (error instanceof ApiError && error.status === 404) return "提示词管理接口不存在，请重启或更新后端服务";
    return error instanceof Error ? error.message : fallback;
}

function formatTime(value?: string | null) {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}
