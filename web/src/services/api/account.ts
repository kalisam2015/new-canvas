import { apiRequest } from "./client";

export type AuthUser = { id: string; username: string; displayName: string; email: string; avatarUrl: string; role: "user" | "admin" };
type AuthResponse = { user: AuthUser };

export function getSetupStatus() { return apiRequest<{ initialized: boolean }>("/api/setup"); }
export async function initializeSetup(input: { username: string; displayName: string; email: string; password: string; confirmPassword: string }) { return (await apiRequest<AuthResponse>("/api/setup", { method: "POST", body: JSON.stringify(input) })).user; }
export async function login(account: string, password: string) { return (await apiRequest<AuthResponse>("/api/auth/login", { method: "POST", body: JSON.stringify({ account, password }) })).user; }
export async function register(input: { username: string; displayName: string; email: string; password: string }) { return (await apiRequest<AuthResponse>("/api/auth/register", { method: "POST", body: JSON.stringify(input) })).user; }
export function logout() { return apiRequest<void>("/api/auth/logout", { method: "POST" }); }
export async function updateProfile(input: Pick<AuthUser, "displayName" | "avatarUrl">) { return (await apiRequest<AuthResponse>("/api/auth/profile", { method: "PATCH", body: JSON.stringify(input) })).user; }
export function changePassword(currentPassword: string, newPassword: string) { return apiRequest<void>("/api/auth/password", { method: "PATCH", body: JSON.stringify({ currentPassword, newPassword }) }); }
export async function getCurrentUser() {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("登录状态读取失败");
    return ((await response.json()) as AuthResponse).user;
}
