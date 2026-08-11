import { apiRequest } from "./client";

export type ChannelProtocol = "openai" | "gemini" | "seedance" | "ark" | "deepgram";
export type ChannelType = "openai" | "gemini" | "seedance" | "ark" | "deepgram";
export type ChannelCapability = "text" | "video-analysis" | "image" | "audio" | "transcription" | "video";
export type ChannelTypeDefinition = { value: ChannelType; label: string; protocol: ChannelProtocol; defaultBaseUrl: string; capabilities: ChannelCapability[]; hint: string; supportsModelTest: boolean; recommendedModels: string[]; modelOptions: string[] };
export type ChannelSettings = { language?: string };
export type PlatformChannel = { id: string; name: string; channelType: ChannelType; protocol: ChannelProtocol; baseUrl: string; models: string[]; modelCapabilities: Record<string, ChannelCapability[]>; settings: ChannelSettings; priority: number; weight: number; enabled: boolean; keyStatus?: "可用" | "不可用" };
export async function getAdminChannels() {
    return (await apiRequest<{ items: PlatformChannel[] }>("/api/admin/channels")).items;
}
export async function getAdminChannelTypes() {
    return (await apiRequest<{ items: ChannelTypeDefinition[] }>("/api/admin/channel-types")).items;
}
export function createAdminChannel(input: { name: string; channelType: ChannelType; baseUrl: string; apiKey: string; models: string[]; modelCapabilities: Record<string, ChannelCapability[]>; settings?: ChannelSettings; priority: number; weight: number; enabled: boolean }) {
    return apiRequest<{ id: string }>("/api/admin/channels", { method: "POST", body: JSON.stringify(input) });
}
export function updateAdminChannel(id: string, input: { name?: string; channelType?: ChannelType; baseUrl?: string; apiKey?: string; models?: string[]; modelCapabilities?: Record<string, ChannelCapability[]>; settings?: ChannelSettings; priority?: number; weight?: number; enabled?: boolean }) {
    return apiRequest<void>(`/api/admin/channels/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}
export function testAdminChannel(id: string) {
    return apiRequest<{ latencyMs: number; models: string[] }>(`/api/admin/channels/${id}/test`, { method: "POST" });
}
export function deleteAdminChannel(id: string) {
    return apiRequest<void>(`/api/admin/channels/${id}`, { method: "DELETE" });
}
