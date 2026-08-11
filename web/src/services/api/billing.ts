import { apiRequest } from "./client";
import { modelOptionName } from "@/stores/use-config-store";

export type BillingSummary = { mode: "platform"; balance: number };
export type GenerationAccess = { allowed: boolean; reason: "" | "insufficient" | "unavailable"; detail?: "channel" | "pricing"; credits?: number; balance?: number };
export type GenerationAccessMeta = { operation?: "generate" | "edit" | "analyze" | "transcription"; count?: number; actualCount?: number; size?: string; quality?: string; duration?: number; resolution?: string; ratio?: string; generateAudio?: boolean; format?: string; inputChars?: number };
export type PricingSnapshot = { featureCode?: string; ruleId?: string; billingMode?: "fixed" | "per_item" | "per_second" | "per_1k_chars" | "per_1k_tokens"; baseCredits?: number; unitCredits?: number; totalCredits?: number; matchedTier?: { resolution?: string; credits?: number } | null; [key: string]: unknown };
export type CreditLedgerItem = { id: string; amount: number; balanceAfter: number; type: "recharge" | "admin_adjust" | "generation_reserve" | "generation_refund"; remark: string; createdAt: string; referenceId: string; sourceType: string; capability: "" | "image" | "video" | "video-analysis" | "audio" | "transcription" | "text"; model: string; orderStatus: "" | GenerationOrderStatus; requestMeta: GenerationAccessMeta; pricingSnapshot: PricingSnapshot; errorMessage: string; pricingRuleDeleted: boolean };
export type AdminCreditLedgerItem = CreditLedgerItem & { userId: string; username: string; displayName: string; referenceId: string; sourceType: string; auditLogId: string; capability: "" | "image" | "video" | "video-analysis" | "audio" | "transcription" | "text"; model: string; orderStatus: "" | AdminGenerationOrder["status"]; operatorId: string; operatorUsername: string; operatorDisplayName: string; requestMeta: GenerationAccessMeta; pricingSnapshot: PricingSnapshot; errorMessage: string };
export type GenerationOrderStatus = "reserved" | "processing" | "submitted" | "completed" | "failed" | "refunded" | "cancelled" | "expired";
export type GenerationOrder = { id: string; capability: "image" | "video" | "video-analysis" | "audio" | "transcription" | "text"; model: string; credits: number; successfulCount?: number; status: GenerationOrderStatus; requestMeta: GenerationAccessMeta; pricingSnapshot: Record<string, unknown>; errorMessage: string; createdAt: string; updatedAt: string };
export type AdminGenerationOrder = GenerationOrder & { userId: string; username: string; displayName: string };
export type AdminAuditLog = { id: string; action: string; targetType: string; targetId: string; details: Record<string, unknown>; createdAt: string; adminId: string; username: string; displayName: string };
export type GenerationEvent = { id: string; type: string; status: string; channelId: string; details: Record<string, unknown>; createdAt: string };
export type PlatformModelOption = { name: string; protocol: "openai" | "gemini" | "seedance" | "ark"; capabilities: Array<"image" | "video" | "audio" | "text" | "video-analysis" | "transcription"> };
export type PlatformServiceOption = { name: string; capability: "transcription"; operation: "transcription"; configured: boolean };
export type VideoPricingTier = { resolution: string; credits: number };
export type RechargePackage = { id: string; name: string; amount: number; credits: number };
export type RechargePackagesResult = { configured: boolean; enabled: boolean; provider: "epay"; items: RechargePackage[] };
export type RechargeOrder = { id: string; orderNo: string; provider: "epay"; paymentType: "cashier" | "alipay" | "wxpay" | "qqpay"; amount: number; credits: number; status: "pending" | "paid" | "credited" | "closed" | "expired"; payUrl: string; providerTradeNo?: string; expiresAt: string; paidAt?: string | null; creditedAt?: string | null; createdAt?: string; updatedAt?: string };
export type PricingRule = {
    id: string;
    ruleNumber: number;
    capability: "image" | "video" | "video-analysis" | "audio" | "transcription" | "text";
    model: string;
    credits: number;
    operation: string;
    priority: number;
    billingMode: "fixed" | "per_item" | "per_second" | "per_1k_chars" | "per_1k_tokens";
    unitCredits: number;
    conditions: Record<string, string | number | boolean | VideoPricingTier[]>;
    enabled: boolean;
    remark: string;
    createdAt: string;
    updatedAt: string;
};
export type ImageFeatureCode = "image.normal" | "image.competitor" | "image.detail" | "text.generate" | "text.reverse_prompt" | "audio.generate" | "video.generate" | "video.storyboard.deepgram_off" | "video.storyboard.deepgram_on" | (string & {});
export type ImageFeaturePrice = { featureCode: ImageFeatureCode; name: string; unitCredits: number; enabled: boolean; remark: string; billingMode?: "fixed" | "per_second" | "per_item"; deepgramEnabled?: boolean | null };

export function getBillingSummary() {
    return apiRequest<BillingSummary>("/api/billing/summary");
}
export function getRechargePackages() {
    return apiRequest<RechargePackagesResult>("/api/billing/recharge-packages");
}
export function createRechargeOrder(input: { packageId?: string; amount?: number }) {
    return apiRequest<RechargeOrder>("/api/billing/recharge-orders", { method: "POST", body: JSON.stringify(input) });
}
export function getRechargeOrder(id: string) {
    return apiRequest<RechargeOrder>(`/api/billing/recharge-orders/${id}`);
}
export function getCreditLedger(filters: { type: string; capability: string; model: string; status: string; startAt: string; endAt: string; page: number; pageSize?: number }) {
    const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize || 20) });
    for (const [key, value] of Object.entries(filters)) if (value && key !== "page" && key !== "pageSize") params.set(key, String(value));
    return apiRequest<{ items: CreditLedgerItem[]; total: number }>(`/api/billing/ledger?${params}`);
}
export function getGenerationOrders(filters: { capability: string; status: string; model: string; startAt: string; endAt: string; page: number; pageSize?: number }) {
    const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize || 20) });
    for (const [key, value] of Object.entries(filters)) if (value && key !== "page" && key !== "pageSize") params.set(key, String(value));
    return apiRequest<{ items: GenerationOrder[]; total: number }>(`/api/billing/generation-orders?${params}`);
}
export function getAdminCreditLedger(filters: { keyword: string; type: string; capability: string; model: string; status: string; startAt: string; endAt: string; page: number; pageSize?: number }) {
    const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize || 20) });
    for (const [key, value] of Object.entries(filters)) if (value && key !== "page" && key !== "pageSize") params.set(key, String(value));
    return apiRequest<{ items: AdminCreditLedgerItem[]; total: number }>(`/api/admin/credit-ledger?${params}`);
}
export function getAdminGenerationOrders(filters: { keyword: string; model: string; capability: string; status: string; startAt: string; endAt: string; page: number; pageSize?: number }) {
    const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize || 20) });
    for (const [key, value] of Object.entries(filters)) if (value && key !== "page" && key !== "pageSize") params.set(key, String(value));
    return apiRequest<{ items: AdminGenerationOrder[]; total: number }>(`/api/admin/generation-orders?${params}`);
}
export function getAdminAuditLogs(filters: { keyword: string; action: string; targetType: string; page: number; pageSize?: number }) {
    const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize || 20) });
    for (const [key, value] of Object.entries(filters)) if (value && key !== "page" && key !== "pageSize") params.set(key, String(value));
    return apiRequest<{ items: AdminAuditLog[]; total: number }>(`/api/admin/audit-logs?${params}`);
}
export async function getAdminGenerationEvents(orderID: string) {
    return (await apiRequest<{ items: GenerationEvent[] }>(`/api/admin/generation-orders/${orderID}/events`)).items;
}
export async function getGenerationEvents(orderID: string) {
    return (await apiRequest<{ items: GenerationEvent[] }>(`/api/billing/generation-orders/${orderID}/events`)).items;
}
export async function getPlatformModelOptions() {
    const result = await apiRequest<{ items: string[]; models?: PlatformModelOption[] }>("/api/platform/models");
    return result.models?.map((item) => ({ ...item, capabilities: item.capabilities || [] })) || result.items.map((name) => ({ name, protocol: "openai" as const, capabilities: [] }));
}
export function getGenerationOrder(id: string) {
    return apiRequest<GenerationOrder>(`/api/billing/generation-orders/${id}`);
}
export function getFeatureAccess(featureCode: ImageFeatureCode) {
    return apiRequest<{ allowed: boolean; billingMode: "fixed" | "per_second" | "per_item"; message?: string }>(`/api/billing/feature-access?featureCode=${encodeURIComponent(featureCode)}`);
}
export function getGenerationReady(capability: "image" | "video" | "video-analysis" | "audio" | "transcription" | "text", model: string) {
    return apiRequest<{ allowed: boolean }>(`/api/billing/generation-ready?capability=${encodeURIComponent(capability)}&model=${encodeURIComponent(modelOptionName(model))}`);
}
export function startImageFeatureOrder(featureCode: ImageFeatureCode, requestedCount: number, idempotencyKey: string) {
    return apiRequest<{ id: string; credits: number }>("/api/billing/image-feature-orders", { method: "POST", body: JSON.stringify({ featureCode, requestedCount, idempotencyKey }) });
}
export function completeImageFeatureOrder(id: string, successfulCount: number) {
    return apiRequest<{ successfulCount: number; credits: number }>(`/api/billing/image-feature-orders/${id}/complete`, { method: "POST", body: JSON.stringify({ successfulCount }) });
}
export async function getPlatformServiceOptions() {
    const result = await apiRequest<{ services?: PlatformServiceOption[] }>("/api/platform/models");
    return result.services || [];
}
export async function getPricingRules() {
    return (await apiRequest<{ items: PricingRule[] }>("/api/admin/pricing-rules")).items;
}
export function createPricingRule(input: Omit<PricingRule, "id" | "ruleNumber" | "createdAt" | "updatedAt">) {
    return apiRequest<{ id: string }>("/api/admin/pricing-rules", { method: "POST", body: JSON.stringify(input) });
}
export function updatePricingRule(id: string, input: Partial<Pick<PricingRule, "credits" | "unitCredits" | "priority" | "billingMode" | "conditions" | "enabled" | "remark">>) {
    return apiRequest<void>(`/api/admin/pricing-rules/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}
export function deletePricingRule(id: string) {
    return apiRequest<void>(`/api/admin/pricing-rules/${id}`, { method: "DELETE" });
}
export async function getImageFeaturePrices() {
    return (await apiRequest<{ items: ImageFeaturePrice[] }>("/api/admin/image-feature-prices")).items;
}
export function updateImageFeaturePrice(featureCode: ImageFeatureCode, input: Pick<ImageFeaturePrice, "unitCredits" | "enabled" | "remark" | "billingMode" | "deepgramEnabled">) {
    return apiRequest<void>(`/api/admin/image-feature-prices/${encodeURIComponent(featureCode)}`, { method: "PATCH", body: JSON.stringify(input) });
}
export function createImageFeaturePrice(input: { featureCode: ImageFeatureCode; type: "image" | "video" | "text" | "audio"; name: string; unitCredits: number; enabled: boolean; remark: string; billingMode?: "fixed" | "per_second" | "per_item"; deepgramEnabled?: boolean }) {
    return apiRequest<{ featureCode: string }>("/api/admin/image-feature-prices", { method: "POST", body: JSON.stringify(input) });
}
