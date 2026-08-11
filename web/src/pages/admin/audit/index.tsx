import { useEffect, useState } from "react";
import { App, Button, Descriptions, Drawer, Input, Select, Table } from "antd";
import { History, RefreshCw } from "lucide-react";

import { getAdminAuditLogs, type AdminAuditLog } from "@/services/api/billing";

const actionNames: Record<string, string> = { "user.update": "用户设置修改", "pricing.create": "创建计费规则", "pricing.update": "修改计费规则", "channel.create": "创建渠道", "channel.update": "修改渠道", "channel.delete": "删除渠道" };
const targetNames: Record<string, string> = { user: "用户", payment_order: "支付订单", pricing_rule: "计费规则", platform_channel: "渠道" };
actionNames["settings.update"] = "修改系统设置";
targetNames.app_setting = "系统设置";
const formatTime = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });

export default function AdminAuditPage() {
    const { message } = App.useApp();
    const [filters, setFilters] = useState({ keyword: "", action: "", targetType: "" });
    const [appliedFilters, setAppliedFilters] = useState(filters);
    const [page, setPage] = useState(1);
    const [result, setResult] = useState<{ items: AdminAuditLog[]; total: number }>({ items: [], total: 0 });
    const [loading, setLoading] = useState(false);
    const [detail, setDetail] = useState<AdminAuditLog | null>(null);

    useEffect(() => {
        let active = true;
        setLoading(true);
        void getAdminAuditLogs({ ...appliedFilters, page }).then((value) => { if (active) setResult(value); }).catch((error) => message.error(error instanceof Error ? error.message : "审计日志读取失败")).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [appliedFilters, message, page]);

    const search = () => { setPage(1); setAppliedFilters({ ...filters, keyword: filters.keyword.trim() }); };

    return <main className="h-full overflow-y-auto bg-background text-foreground">
        <section className="mx-auto max-w-7xl px-6 py-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><div className="mb-2 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><History className="size-4" />管理后台</div><h1 className="text-2xl font-semibold">审计中心</h1></div><Button icon={<RefreshCw className="size-4" />} onClick={search}>刷新</Button></div>
            <div className="mb-4 flex flex-wrap gap-2"><Input value={filters.keyword} onChange={(event) => setFilters({ ...filters, keyword: event.target.value })} onPressEnter={search} allowClear placeholder="管理员、操作或关联编号" className="!w-60" /><Select value={filters.action} onChange={(value) => setFilters({ ...filters, action: value })} className="!w-40" options={[{ value: "", label: "全部操作" }, ...Object.entries(actionNames).map(([value, label]) => ({ value, label }))]} /><Select value={filters.targetType} onChange={(value) => setFilters({ ...filters, targetType: value })} className="!w-32" options={[{ value: "", label: "全部对象" }, ...Object.entries(targetNames).map(([value, label]) => ({ value, label }))]} /><Button type="primary" onClick={search}>查询</Button></div>
            <Table<AdminAuditLog> rowKey="id" loading={loading} dataSource={result.items} scroll={{ x: 1080 }} onRow={(item) => ({ onClick: () => setDetail(item), className: "cursor-pointer" })} pagination={{ current: page, pageSize: 20, total: result.total, showSizeChanger: false, position: ["bottomRight"], showTotal: (total) => `共 ${total} 条`, onChange: setPage }} columns={[
                { title: "管理员", key: "admin", width: 180, render: (_, item) => <div><div className="font-medium">{item.displayName}</div><div className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">@{item.username}</div></div> },
                { title: "操作", dataIndex: "action", width: 180, render: (value: string) => actionNames[value] || value },
                { title: "关联对象", dataIndex: "targetType", width: 130, render: (value: string) => targetNames[value] || value },
                { title: "关联编号", dataIndex: "targetId", width: 280, ellipsis: true, render: (value: string) => <span className="font-mono text-xs">{value}</span> },
                { title: "操作时间", dataIndex: "createdAt", width: 185, render: formatTime },
            ]} />
        </section>
        <Drawer title="审计记录详情" open={Boolean(detail)} onClose={() => setDetail(null)} width={620} destroyOnHidden>{detail ? <Descriptions bordered column={1} size="small" items={[
            { key: "admin", label: "管理员", children: `${detail.displayName} (@${detail.username})` },
            { key: "action", label: "操作", children: actionNames[detail.action] || detail.action },
            { key: "target", label: "关联对象", children: targetNames[detail.targetType] || detail.targetType },
            { key: "targetId", label: "关联编号", children: <span className="break-all font-mono text-xs">{detail.targetId}</span> },
            { key: "created", label: "操作时间", children: formatTime(detail.createdAt) },
            { key: "details", label: "变更快照", children: <pre className="m-0 max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(detail.details, null, 2)}</pre> },
        ]} /> : null}</Drawer>
    </main>;
}
