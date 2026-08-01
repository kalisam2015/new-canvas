import { useCallback } from "react";
import { App } from "antd";

import { getGenerationAccess, type GenerationAccessMeta } from "@/services/api/billing";
import { decodeChannelModel } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

type Capability = "image" | "video" | "video-analysis" | "audio" | "transcription" | "text";

const capabilityName: Record<Capability, string> = {
    image: "生图",
    video: "生视频",
    "video-analysis": "视频理解",
    audio: "生音频",
    transcription: "语音转写",
    text: "生成文本",
};

export function useGenerationAccess() {
    const { message, modal } = App.useApp();
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);
    const openRechargeDialog = useUserStore((state) => state.openRechargeDialog);
    return useCallback(
        async (capability: Capability, model: string, meta: GenerationAccessMeta = {}) => {
            if (!user) {
                message.info("登录后才能使用生成能力");
                openAuthDialog();
                return false;
            }
            try {
                const normalizedModel = decodeChannelModel(model)?.model || model;
                const access = await getGenerationAccess(capability, normalizedModel, meta);
                if (access.allowed) return true;
                if (access.reason === "insufficient") {
                    message.warning(`当前任务需要 ${access.credits || 0} 点，账户余额不足`);
                    openRechargeDialog();
                    return false;
                }
                modal.warning({
                    title: access.detail === "channel" ? "模型渠道未启用" : `${capabilityName[capability]}未配置价格`,
                    content:
                        access.detail === "channel"
                            ? `模型“${decodeChannelModel(model)?.model || model}”没有可用的后台渠道，请联系管理员启用渠道。`
                            : `当前是 ${capabilityName[capability]} 操作。模型“${decodeChannelModel(model)?.model || model}”尚未配置对应的计费规则，请联系管理员设置价格。`,
                    okText: "知道了",
                    centered: true,
                });
                return false;
            } catch (error) {
                message.error(error instanceof Error ? error.message : "生成权限检查失败");
                return false;
            }
        },
        [message, modal, openAuthDialog, openRechargeDialog, user],
    );
}
