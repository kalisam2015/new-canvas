import { Alert, Button, Modal, Progress } from "antd";
import { Cpu, Film, Music2, Square } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { BROWSER_COMPOSE_WARNING_BYTES, estimateBrowserComposeMemoryBytes, type BrowserVideoComposePhase } from "@/services/browser-video-compose";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData } from "@/types/canvas";

type Props = {
    open: boolean;
    videos: CanvasNodeData[];
    narration?: CanvasNodeData | null;
    loading: boolean;
    progress: number;
    phase: BrowserVideoComposePhase | "";
    error: string;
    onSubmit: () => void;
    onCancel: () => void;
};

export function CanvasVideoComposeDialog({ open, videos, narration, loading, progress, phase, error, onSubmit, onCancel }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const wordCount = narration?.metadata?.audioTimeline?.words.length || 0;
    const totalBytes = videos.reduce((sum, video) => sum + (video.metadata?.bytes || 0), 0) + (narration?.metadata?.bytes || 0);
    return (
        <Modal title={null} open={open} onCancel={loading ? undefined : onCancel} footer={null} width={620} centered destroyOnHidden closable={!loading}>
            <div className="space-y-5 pt-1" style={{ color: theme.node.text }}>
                <div className="flex items-center gap-3">
                    <Film className="size-5" />
                    <div>
                        <div className="text-base font-semibold">合并视频</div>
                        <div className="mt-0.5 text-xs opacity-50">{videos.length} 个片段 · 1080×1920 · 30fps · H.264 8Mbps · AAC 192kbps</div>
                    </div>
                </div>

                {narration ? (
                    <div className="flex items-center gap-3 border-y py-3" style={{ borderColor: theme.toolbar.border }}>
                        <Music2 className="size-4 shrink-0 opacity-55" />
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{narration.title || "统一旁白"}</div>
                            <div className="mt-0.5 text-xs opacity-50">{wordCount ? `优先使用 ${wordCount} 个字词时间戳，匹配失败时分析停顿` : "分析旁白停顿生成镜头时间轴"}，并替换所有片段原声</div>
                        </div>
                        {narration.metadata?.durationMs ? <span className="text-xs opacity-45">{formatDuration(narration.metadata.durationMs)}</span> : null}
                    </div>
                ) : null}

                <div>
                    <div className="mb-2 text-xs font-medium opacity-55">片段顺序</div>
                    <div className="max-h-48 divide-y overflow-y-auto border-y" style={{ borderColor: theme.toolbar.border }}>
                        {videos.map((video, index) => (
                            <div key={video.id} className="flex items-center gap-3 py-2.5">
                                <span className="w-6 shrink-0 text-right text-xs opacity-40">{String(index + 1).padStart(2, "0")}</span>
                                <Film className="size-4 shrink-0 opacity-45" />
                                <span className="min-w-0 flex-1 truncate text-sm">{video.title || `视频 ${index + 1}`}</span>
                                {video.metadata?.durationMs ? <span className="text-xs opacity-40">{formatDuration(video.metadata.durationMs)}</span> : null}
                            </div>
                        ))}
                    </div>
                </div>

                <div className="flex items-start gap-3 border-y py-3 text-sm" style={{ borderColor: theme.toolbar.border }}>
                    <Cpu className="mt-0.5 size-4 shrink-0 opacity-55" />
                    <div className="min-w-0">
                        <div className="font-medium">浏览器本地合成</div>
                        <div className="mt-1 text-xs leading-5 opacity-50">首次使用会加载约 31MB 的处理引擎，视频不会上传服务器。{totalBytes ? ` 当前媒体约 ${formatBytes(totalBytes)}。` : ""}</div>
                    </div>
                </div>

                {totalBytes > BROWSER_COMPOSE_WARNING_BYTES ? <Alert type="warning" showIcon message="当前媒体较大" description={`预计处理过程可能占用约 ${formatBytes(estimateBrowserComposeMemoryBytes(totalBytes))} 内存。点击开始后会再次按实际文件大小询问是否继续。`} /> : null}

                {loading ? (
                    <div>
                        <div className="mb-1.5 flex items-center justify-between text-xs opacity-55"><span>{phase || "准备处理"}</span><span>{Math.max(0, Math.min(100, progress))}%</span></div>
                        <Progress percent={Math.max(0, Math.min(100, progress))} status="active" showInfo={false} strokeColor={theme.toolbar.activeText} />
                    </div>
                ) : null}
                {error ? <Alert type="error" showIcon message={error} /> : null}

                <div className="flex justify-end gap-2">
                    <Button onClick={onCancel} icon={loading ? <Square className="size-4" /> : undefined}>{loading ? "停止" : "取消"}</Button>
                    <Button type="primary" loading={loading} disabled={loading || videos.length < 2} onClick={onSubmit} icon={<Film className="size-4" />}>开始合并</Button>
                </div>
            </div>
        </Modal>
    );
}

function formatBytes(value: number) {
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)}MB`;
    return `${Math.max(1, Math.round(value / 1024))}KB`;
}

function formatDuration(durationMs: number) {
    const total = Math.max(0, Math.round(durationMs / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
