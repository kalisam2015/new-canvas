import { apiRequest } from "./client";

export type AuthSettings = {
    emailVerificationRequired: boolean;
};

export type AdminSystemSettings = AuthSettings & {
    smtpConfigured: boolean;
    onlinePaymentEnabled: boolean;
    paymentConfigured: boolean;
};

export function getAuthSettings() {
    return apiRequest<AuthSettings>("/api/auth/settings");
}

export function sendEmailCode(email: string) {
    return apiRequest<{ expiresIn: number; cooldown: number }>("/api/auth/email-code", { method: "POST", body: JSON.stringify({ email, purpose: "register" }) });
}

export function getAdminSystemSettings() {
    return apiRequest<AdminSystemSettings>("/api/admin/system-settings");
}

export function updateAdminSystemSettings(input: Partial<Pick<AdminSystemSettings, "emailVerificationRequired" | "onlinePaymentEnabled">>) {
    return apiRequest<AdminSystemSettings>("/api/admin/system-settings", { method: "PATCH", body: JSON.stringify(input) });
}
