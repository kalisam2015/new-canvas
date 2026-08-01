import { Tag, Timeline, type DescriptionsProps } from "antd";

import type { CreditLedgerItem, GenerationEvent } from "@/services/api/billing";

const capabilityNames = { image: "生图", video: "视频", "video-analysis": "视频理解", audio: "音频", transcription: "语音转写", text: "文本" };
const operationNames = { generate: "生成", edit: "编辑", analyze: "视频分析", transcription: "语音转写" };
const billingModeNames = { fixed: "固定价格", per_item: "按数量", per_second: "按秒", per_1k_chars: "每千字符", per_1k_tokens: "每千 Token" };
const eventNames: Record<string, string> = { reserved: "额度预扣", processing: "已提交请求", submitted: "上游任务已创建", completed: "生成完成", refunded: "额度已退款", cancelled: "任务已取消", expired: "订单已过期", failed: "生成失败" };
type TraceItem = Pick<CreditLedgerItem, "referenceId" | "capability" | "model" | "requestMeta" | "pricingSnapshot" | "pricingRuleDeleted" | "errorMessage">;

export function generationTraceItems(item: TraceItem): NonNullable<DescriptionsProps["items"]> {
    if (!item.referenceId || !item.model) return [];
    const meta = item.requestMeta;
    const snapshot = item.pricingSnapshot;
    const capability = item.capability ? capabilityNames[item.capability] : "生成";
    const request = [operationNames[meta.operation || "generate"], meta.count && `请求 ${meta.count} 张`, meta.actualCount && `实际 ${meta.actualCount} 张`, meta.size, meta.quality, meta.duration && `${meta.duration} 秒`, meta.resolution, meta.ratio, meta.generateAudio === true ? "含音频" : meta.generateAudio === false ? "不含音频" : "", meta.format].filter(Boolean).join(" / ");
    const unit = snapshot.billingMode === "fixed" ? snapshot.baseCredits : snapshot.unitCredits;
    const price = snapshot.billingMode ? `${billingModeNames[snapshot.billingMode]}${unit !== undefined ? `，${unit} 点` : ""}` : "-";
    return [
        { key: "generation", label: "生成请求", children: `${capability} / ${item.model}${request ? ` / ${request}` : ""}` },
        { key: "price", label: "当时计费", children: price },
        { key: "total", label: "当时应扣", children: snapshot.totalCredits === undefined ? "-" : `${snapshot.totalCredits} 点` },
        ...(snapshot.ruleId ? [{ key: "rule", label: "规则状态", children: item.pricingRuleDeleted ? <Tag color="default">历史规则已删除</Tag> : <Tag color="blue">规则快照已保留</Tag> }] : []),
        ...(item.errorMessage ? [{ key: "error", label: "失败原因", children: <span className="break-all">{item.errorMessage}</span> }] : []),
    ];
}

export function GenerationTimeline({ events }: { events: GenerationEvent[] }) {
    if (!events.length) return null;
    return <div className="mt-5 border-t border-black/5 pt-4 dark:border-white/10"><div className="mb-3 text-sm font-medium">订单时间线</div><Timeline items={events.map((event) => ({ children: <div><div>{eventNames[event.type] || event.type}</div><div className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">{new Date(event.createdAt).toLocaleString("zh-CN", { hour12: false })}</div></div>, color: event.status === "refunded" || event.status === "failed" ? "red" : event.status === "completed" ? "green" : "blue" }))} /></div>;
}
