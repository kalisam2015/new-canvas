import { Empty, Spin, Switch, Tag } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchPromptSources } from "@/services/api/prompts";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";

export function ConfigPromptSources() {
    const queryClient = useQueryClient();
    const sourceVisibility = usePromptSourceStore((state) => state.sourceVisibility);
    const isSourceEnabled = usePromptSourceStore((state) => state.isSourceEnabled);
    const setSourceEnabled = usePromptSourceStore((state) => state.setSourceEnabled);
    const sourcesQuery = useQuery({ queryKey: ["prompt-sources"], queryFn: fetchPromptSources });
    const openSources = (sourcesQuery.data || []).filter((source) => source.enabled && source.visibleToUsers);

    const toggleSource = (sourceId: string, enabled: boolean) => {
        setSourceEnabled(sourceId, enabled);
        void Promise.all([
            queryClient.invalidateQueries({ queryKey: ["prompts"] }),
            queryClient.invalidateQueries({ queryKey: ["side-panel-prompts"] }),
            queryClient.invalidateQueries({ queryKey: ["prompt-sources"] }),
        ]);
    };

    return (
        <div>
            {sourcesQuery.isLoading ? <div className="flex justify-center py-12"><Spin /></div> : null}
            {!sourcesQuery.isLoading && !openSources.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="管理员暂未开放提示词来源" className="py-12" /> : null}
            <div className="space-y-2">
                {openSources.map((source) => (
                    <div key={source.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 px-4 py-3 dark:border-stone-800">
                        <Switch size="small" checked={isSourceEnabled(source.id)} onChange={(checked) => toggleSource(source.id, checked)} />
                        <div className="min-w-[220px] flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-sm font-semibold">{source.name}</span>
                                {source.builtIn ? <Tag className="m-0 shrink-0 text-[10px]">内置</Tag> : null}
                            </div>
                            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                                <a className="max-w-full truncate hover:text-stone-800 hover:underline dark:hover:text-stone-200" href={source.homepage || source.url} target="_blank" rel="noreferrer">
                                    {source.homepage || source.url}
                                </a>
                                <span className="tabular-nums">{source.itemCount || 0} 条</span>
                                {source.lastError ? <Tag color="error" className="m-0 text-[10px]" title={source.lastError}>失败</Tag> : source.lastSuccessAt ? <Tag color="success" className="m-0 text-[10px]">正常</Tag> : <Tag className="m-0 text-[10px]">未同步</Tag>}
                                <span>{source.lastSuccessAt ? `上次成功 ${formatTime(source.lastSuccessAt)}` : "尚未拉取"}</span>
                                {sourceVisibility[source.id] === false ? <span className="text-stone-400">已对你隐藏</span> : null}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function formatTime(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
