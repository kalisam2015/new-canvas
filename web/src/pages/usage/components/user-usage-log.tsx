import { useEffect, useState } from "react";
import { App, Button, Descriptions, Drawer, Input, Select, Table, Tag } from "antd";
import { RefreshCw } from "lucide-react";

import { getCreditLedger, getGenerationEvents, type CreditLedgerItem, type GenerationEvent, type GenerationOrderStatus } from "@/services/api/billing";
import { GenerationTimeline, generationTraceItems } from "@/lib/generation-trace";

const capabilityNames = { image: "生图", video: "视频", "video-analysis": "视频理解", audio: "音频", transcription: "语音转写", text: "文本" };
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
    return { type: "", capability: "", model: "", status: "", startAt: dateTimeLocal(start), endAt: dateTimeLocal(end) };
}

function relatedSummary(item: CreditLedgerItem) {
    if (item.model) return [item.capability ? capabilityNames[item.capability] : "", item.model].filter(Boolean).join(" / ");
    return item.remark || "-";
}

export function UserUsageLog() {
    const { message } = App.useApp();
    const [initialFilters] = useState(defaultFilters);
    const [filters, setFilters] = useState(initialFilters);
    const [appliedFilters, setAppliedFilters] = useState(() => ({ ...initialFilters, startAt: toISO(initialFilters.startAt), endAt: toISO(initialFilters.endAt) }));
    const [page, setPage] = useState(1);
    const [refreshKey, setRefreshKey] = useState(0);
    const [result, setResult] = useState<{ items: CreditLedgerItem[]; total: number }>({ items: [], total: 0 });
    const [loading, setLoading] = useState(false);
    const [detail, setDetail] = useState<CreditLedgerItem | null>(null);
    const [events, setEvents] = useState<GenerationEvent[]>([]);

    useEffect(() => {
        let active = true;
        setLoading(true);
        void getCreditLedger({ ...appliedFilters, page }).then((value) => { if (active) setResult(value); }).catch((error) => message.error(error instanceof Error ? error.message : "使用日志读取失败")).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [appliedFilters, message, page, refreshKey]);

    useEffect(() => {
        let active = true;
        if (!detail?.referenceId || !detail.model) {
            setEvents([]);
            return;
        }
        void getGenerationEvents(detail.referenceId).then((items) => { if (active) setEvents(items); }).catch(() => { if (active) setEvents([]); });
        return () => { active = false; };
    }, [detail?.model, detail?.referenceId]);

    const search = () => {
        setPage(1);
        setAppliedFilters({ ...filters, model: filters.model.trim(), startAt: toISO(filters.startAt), endAt: toISO(filters.endAt) });
    };

    return <div className="h-[630px]">
        <div className="mb-4 flex flex-wrap gap-2">
            <Select value={filters.type} onChange={(type) => setFilters({ ...filters, type })} className="!w-32" options={[{ value: "", label: "全部类型" }, ...Object.entries(typeNames).map(([value, label]) => ({ value, label }))]} />
            <Select value={filters.capability} onChange={(capability) => setFilters({ ...filters, capability })} className="!w-28" options={[{ value: "", label: "全部能力" }, ...Object.entries(capabilityNames).map(([value, label]) => ({ value, label }))]} />
            <Input value={filters.model} onChange={(event) => setFilters({ ...filters, model: event.target.value })} onPressEnter={search} allowClear placeholder="模型名称" className="!w-44" />
            <Select value={filters.status} onChange={(status) => setFilters({ ...filters, status })} className="!w-28" options={[{ value: "", label: "全部状态" }, ...Object.entries(statusNames).map(([value, label]) => ({ value, label }))]} />
            <Input type="datetime-local" value={filters.startAt} onChange={(event) => setFilters({ ...filters, startAt: event.target.value })} className="!w-52" aria-label="开始时间" />
            <Input type="datetime-local" value={filters.endAt} onChange={(event) => setFilters({ ...filters, endAt: event.target.value })} className="!w-52" aria-label="结束时间" />
            <Button type="primary" onClick={search}>查询</Button>
            <Button icon={<RefreshCw className="size-4" />} onClick={() => setRefreshKey((value) => value + 1)}>刷新</Button>
        </div>
        <Table<CreditLedgerItem> rowKey="id" loading={loading} dataSource={result.items} scroll={{ x: 980 }} className="[&_.ant-table-wrapper]:h-[570px]" onRow={(item) => ({ onClick: () => setDetail(item), className: "cursor-pointer" })} pagination={{ current: page, pageSize: 12, total: result.total, showSizeChanger: false, position: ["bottomRight"], showTotal: (total) => `共 ${total} 条`, onChange: setPage }} columns={[
            { title: "类型", dataIndex: "type", width: 120, render: (value: CreditLedgerItem["type"]) => <Tag color={typeColors[value]}>{typeNames[value]}</Tag> },
            { title: "关联内容", key: "related", width: 240, ellipsis: true, render: (_, item) => relatedSummary(item) },
            { title: "变动", dataIndex: "amount", width: 100, render: (value: number) => <Tag color={value > 0 ? "success" : "error"}>{value > 0 ? "+" : ""}{value}</Tag> },
            { title: "变动后余额", dataIndex: "balanceAfter", width: 120, render: (value: number) => `${value} 点` },
            { title: "订单状态", dataIndex: "orderStatus", width: 110, render: (value: CreditLedgerItem["orderStatus"]) => value ? statusNames[value] : "-" },
            { title: "时间", dataIndex: "createdAt", width: 180, render: formatTime },
        ]} />
        <Drawer title="使用详情" open={Boolean(detail)} onClose={() => setDetail(null)} width={560} destroyOnHidden>{detail ? <><Descriptions bordered column={1} size="small" items={[
            { key: "type", label: "变动类型", children: <Tag color={typeColors[detail.type]}>{typeNames[detail.type]}</Tag> },
            { key: "amount", label: "变动点数", children: `${detail.amount > 0 ? "+" : ""}${detail.amount} 点` },
            { key: "balance", label: "变动后余额", children: `${detail.balanceAfter} 点` },
            { key: "related", label: "关联内容", children: relatedSummary(detail) },
            { key: "status", label: "订单状态", children: detail.orderStatus ? statusNames[detail.orderStatus] : "-" },
            ...generationTraceItems(detail),
            { key: "remark", label: "备注", children: detail.remark || "-" },
            { key: "created", label: "创建时间", children: formatTime(detail.createdAt) },
            { key: "id", label: "流水编号", children: <span className="break-all font-mono text-xs">{detail.id}</span> },
            ...(detail.referenceId ? [{ key: "reference", label: "关联编号", children: <span className="break-all font-mono text-xs">{detail.referenceId}</span> }] : []),
        ]} /><GenerationTimeline events={events} /></> : null}</Drawer>
    </div>;
}
