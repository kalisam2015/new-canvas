import { PlatformChannelManager } from "@/components/layout/platform-channel-manager";

export default function AdminChannelsPage() {
    return (
        <main className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
            <div className="mx-auto max-w-7xl">
                <div className="mb-6">
                    <h1 className="text-2xl font-semibold">渠道管理</h1>
                    <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">管理服务器统一使用的上游渠道、模型能力和路由权重。</p>
                </div>
                <PlatformChannelManager />
            </div>
        </main>
    );
}
