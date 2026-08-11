import { useEffect, useState } from "react";
import { App, Button, Descriptions, Drawer, Input, Select, Table, Tag } from "antd";
import { ReceiptText, RefreshCw } from "lucide-react";

import { getAdminCreditLedger, getAdminGenerationEvents, type AdminCreditLedgerItem, type GenerationEvent, type GenerationOrderStatus } from "@/services/api/billing";
import { GenerationTimeline, generationTraceItems } from "@/lib/generation-trace";

const capabilityNames = { image: "生图", video: "视频", "video-analysis": "视频理解", audio: "音频", transcription: "语音转写", text: "文本" };
const featureNames: Record<string, string> = {
    "image.normal": "普通生图",
    "image.competitor": "竞品复刻",
    "image.detail": "详情图生成",
    "text.reverse_prompt": "关键词反推",
    "text.generate": "文本生成",
    "audio.generate": "音频生成",
    "video.generate": "视频生成",
    "video.storyboard.deepgram_off": "反推视频分镜（未启用口播校准）",
    "video.storyboard.deepgram_on": "反推视频分镜（启用口播校准）",
};
const typeNames = { recharge: "充值到账", admin_adjust: "管理员调额", generation_reserve: "生成预扣", generation_refund: "生成退款" };
const typeColors = { recharge: "success", admin_adjust: "processing", generation_reserve: "error", generation_refund: "success" } as const;
const statusNames: Record<GenerationOrderStatus, string> = { reserved: "预扣中", processing: "请求中", submitted: "执行中", completed: "已完成", failed: "失败", refunded: "已退款", cancelled: "已取消", expired: "已过期" };
const formatTime = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });
const toISO = (value: string) => (value ? new Date(value).toISOString() : "");
const pad = (value: number) => String(value).padStart(2, "0");

function defaultFilters() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(now);
    end.setHours(end.getHours() + 1);
    const dateTimeLocal = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
    return { keyword: "", type: "", capability: "", model: "", status: "", startAt: dateTimeLocal(start), endAt: dateTimeLocal(end) };
}

function relatedSummary(item: AdminCreditLedgerItem) {
    const feature = item.pricingSnapshot.featureCode;
    if (typeof feature === "string" && featureNames[feature]) return featureNames[feature];
    if (item.model) return [item.capability ? capabilityNames[item.capability] : "", item.model].filter(Boolean).join(" / ");
    return item.remark || "-";
}

export default function AdminConsumptionPage() {
    const { message } = App.useApp();
    const [initialFilters] = useState(defaultFilters);
    const [filters, setFilters] = useState(initialFilters);
    const [appliedFilters, setAppliedFilters] = useState(() => ({ ...initialFilters, startAt: toISO(initialFilters.startAt), endAt: toISO(initialFilters.endAt) }));
    const [page, setPage] = useState(1);
    const [refreshKey, setRefreshKey] = useState(0);
    const [result, setResult] = useState<{ items: AdminCreditLedgerItem[]; total: number }>({ items: [], total: 0 });
    const [loading, setLoading] = useState(false);
    const [detail, setDetail] = useState<AdminCreditLedgerItem | null>(null);
    const [events, setEvents] = useState<GenerationEvent[]>([]);

    useEffect(() => {
        let active = true;
        setLoading(true);
        void getAdminCreditLedger({ ...appliedFilters, page }).then((value) => { if (active) setResult(value); }).catch((error) => message.error(error instanceof Error ? error.message : "使用日志读取失败")).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [appliedFilters, message, page, refreshKey]);

    useEffect(() => {
        let active = true;
        if (!detail?.referenceId || !detail.model) {
            setEvents([]);
            return;
        }
        void getAdminGenerationEvents(detail.referenceId).then((items) => { if (active) setEvents(items); }).catch(() => { if (active) setEvents([]); });
        return () => { active = false; };
    }, [detail?.model, detail?.referenceId]);

    const search = () => {
        setPage(1);
        setAppliedFilters({ ...filters, keyword: filters.keyword.trim(), model: filters.model.trim(), startAt: toISO(filters.startAt), endAt: toISO(filters.endAt) });
    };

    return <main className="flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
        <section className="mx-auto flex h-full min-h-0 w-full max-w-7xl flex-1 flex-col px-6 py-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><ReceiptText className="size-4" />管理后台</div><h1 className="text-2xl font-semibold">使用日志</h1><p className="mt-2 text-sm text-stone-500 dark:text-stone-400">按时间查看全部账户的充值、调额、生成预扣与退款，可追溯关联订单和管理员操作。</p></div><Button icon={<RefreshCw className="size-4" />} onClick={() => setRefreshKey((value) => value + 1)}>刷新</Button></div>
            <div className="mb-4 flex flex-wrap gap-2">
                <Input value={filters.keyword} onChange={(event) => setFilters({ ...filters, keyword: event.target.value })} onPressEnter={search} allowClear placeholder="用户名、昵称或邮箱" className="!w-56" />
                <Select value={filters.type} onChange={(type) => setFilters({ ...filters, type })} className="!w-32" options={[{ value: "", label: "全部类型" }, ...Object.entries(typeNames).map(([value, label]) => ({ value, label }))]} />
                <Select value={filters.capability} onChange={(capability) => setFilters({ ...filters, capability })} className="!w-28" options={[{ value: "", label: "全部能力" }, ...Object.entries(capabilityNames).map(([value, label]) => ({ value, label }))]} />
                <Input value={filters.model} onChange={(event) => setFilters({ ...filters, model: event.target.value })} onPressEnter={search} allowClear placeholder="模型名称" className="!w-44" />
                <Select value={filters.status} onChange={(status) => setFilters({ ...filters, status })} className="!w-28" options={[{ value: "", label: "全部状态" }, ...Object.entries(statusNames).map(([value, label]) => ({ value, label }))]} />
                <Input type="datetime-local" value={filters.startAt} onChange={(event) => setFilters({ ...filters, startAt: event.target.value })} className="!w-52" aria-label="开始时间" />
                <Input type="datetime-local" value={filters.endAt} onChange={(event) => setFilters({ ...filters, endAt: event.target.value })} className="!w-52" aria-label="结束时间" />
                <Button type="primary" onClick={search}>查询</Button>
            </div>
            <div className="min-h-0 flex-1"><Table<AdminCreditLedgerItem> className="h-full" rowKey="id" loading={loading} dataSource={result.items} scroll={{ x: "max-content", y: "calc(100dvh - 425px)" }} onRow={(item) => ({ onClick: () => setDetail(item), className: "cursor-pointer" })} pagination={{ current: page, pageSize: 20, total: result.total, showSizeChanger: false, position: ["bottomRight"], showTotal: (total) => `共 ${total} 条`, onChange: setPage }} columns={[
                { title: "用户", key: "user", width: 170, render: (_, item) => <div><div className="font-medium">{item.displayName}</div><div className="mt-0.5 text-xs text-stone-500">@{item.username}</div></div> },
                { title: "类型", dataIndex: "type", width: 120, render: (value: AdminCreditLedgerItem["type"]) => <Tag color={typeColors[value]}>{typeNames[value]}</Tag> },
                { title: "关联内容", key: "related", width: 220, ellipsis: true, render: (_, item) => relatedSummary(item) },
                { title: "变动", dataIndex: "amount", width: 90, render: (value: number) => <Tag color={value > 0 ? "success" : "error"}>{value > 0 ? "+" : ""}{value}</Tag> },
                { title: "变动后余额", dataIndex: "balanceAfter", width: 120, render: (value: number) => `${value} 点` },
                { title: "订单状态", dataIndex: "orderStatus", width: 110, render: (value: AdminCreditLedgerItem["orderStatus"]) => value ? statusNames[value] : "-" },
                { title: "时间", dataIndex: "createdAt", width: 180, render: formatTime },
            ]} /></div>
        </section>
        <Drawer title="使用详情" open={Boolean(detail)} onClose={() => setDetail(null)} width={640} destroyOnHidden>{detail ? <><Descriptions bordered column={1} size="small" items={[
            { key: "user", label: "用户", children: `${detail.displayName} (@${detail.username})` },
            { key: "type", label: "变动类型", children: <Tag color={typeColors[detail.type]}>{typeNames[detail.type]}</Tag> },
            { key: "amount", label: "变动点数", children: `${detail.amount > 0 ? "+" : ""}${detail.amount} 点` },
            { key: "balance", label: "变动后余额", children: `${detail.balanceAfter} 点` },
            { key: "related", label: "关联内容", children: relatedSummary(detail) },
            { key: "status", label: "订单状态", children: detail.orderStatus ? statusNames[detail.orderStatus] : "-" },
            ...generationTraceItems(detail),
            { key: "remark", label: "备注", children: detail.remark || "-" },
            { key: "operator", label: "操作人", children: detail.operatorUsername ? `${detail.operatorDisplayName} (@${detail.operatorUsername})` : "系统" },
            { key: "created", label: "创建时间", children: formatTime(detail.createdAt) },
            { key: "id", label: "流水编号", children: <span className="break-all font-mono text-xs">{detail.id}</span> },
            ...(detail.referenceId ? [{ key: "reference", label: "关联编号", children: <span className="break-all font-mono text-xs">{detail.referenceId}</span> }] : []),
            ...(detail.auditLogId ? [{ key: "audit", label: "审计编号", children: <span className="break-all font-mono text-xs">{detail.auditLogId}</span> }] : []),
        ]} /><GenerationTimeline events={events} /></> : null}</Drawer>
    </main>;
}
