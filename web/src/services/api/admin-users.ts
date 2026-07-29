import { apiRequest } from "./client";

export type AdminUser = { id: string; username: string; displayName: string; email: string; role: "user" | "admin"; status: "active" | "disabled"; balance: number; createdAt: string; lastLoginAt: string | null };
export async function getAdminUsers(keyword = "", status = "") { const params = new URLSearchParams(); if (keyword) params.set("keyword", keyword); if (status) params.set("status", status); return (await apiRequest<{ items: AdminUser[] }>(`/api/admin/users?${params}`)).items; }
export function updateAdminUser(id: string, input: Partial<Pick<AdminUser, "displayName" | "status" | "role" | "balance">> & { password?: string; remark?: string }) { return apiRequest<void>(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(input) }); }
