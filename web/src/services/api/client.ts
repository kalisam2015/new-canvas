export class ApiError extends Error {
    constructor(
        public readonly code: string,
        public readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers }, credentials: "same-origin" });
    if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
        throw new ApiError(body?.code || "REQUEST_FAILED", response.status, body?.message || "请求失败，请稍后重试");
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
}
