import { App } from "antd";
import { useEffect, useRef } from "react";

import { getUserPreferences, saveUserPreferences } from "@/services/api/preferences";
import { useConfigStore } from "@/stores/use-config-store";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";
import { useUserStore } from "@/stores/use-user-store";

const SAVE_DELAY_MS = 800;
const SAVE_RETRY_DELAY_MS = 5000;

export function useUserPreferencesSync() {
    const { message } = App.useApp();
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const applyConfigPreferences = useConfigStore((state) => state.applyPreferences);
    const resetConfigPreferences = useConfigStore((state) => state.resetPreferences);
    const config = useConfigStore((state) => state.config);
    const webdav = useConfigStore((state) => state.webdav);
    const applyPromptPreferences = usePromptSourceStore((state) => state.applyPreferences);
    const resetPromptPreferences = usePromptSourceStore((state) => state.resetPreferences);
    const sourceVisibility = usePromptSourceStore((state) => state.sourceVisibility);
    const schedule = usePromptSourceStore((state) => state.schedule);
    const loadedUserIdRef = useRef("");
    const savingRef = useRef(false);
    const dirtyRef = useRef(false);
    const timerRef = useRef<number | null>(null);
    const errorNotifiedRef = useRef(false);

    useEffect(() => {
        if (!ready) return;
        if (!user) {
            loadedUserIdRef.current = "";
            resetConfigPreferences();
            resetPromptPreferences();
            return;
        }
        if (loadedUserIdRef.current === user.id) return;
        let cancelled = false;
        void getUserPreferences()
            .then((preferences) => {
                if (cancelled) return;
                applyConfigPreferences(preferences.config, preferences.webdav);
                applyPromptPreferences(preferences.promptSources);
                loadedUserIdRef.current = user.id;
            })
            .catch(() => {
                if (!cancelled) message.error("偏好读取失败");
            });
        return () => {
            cancelled = true;
        };
    }, [applyConfigPreferences, applyPromptPreferences, ready, resetConfigPreferences, resetPromptPreferences, user]);

    useEffect(() => {
        if (!ready || !user || loadedUserIdRef.current !== user.id) return;
        dirtyRef.current = true;
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            void flushSave();
        }, SAVE_DELAY_MS);
        return () => {
            if (timerRef.current) {
                window.clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, [config, ready, schedule, sourceVisibility, user?.id, webdav]);

    async function flushSave() {
        if (!ready || !user || loadedUserIdRef.current !== user.id) return;
        if (savingRef.current) return;
        savingRef.current = true;
        try {
            while (dirtyRef.current) {
                dirtyRef.current = false;
                const { config, webdav } = useConfigStore.getState();
                const { sourceVisibility, schedule } = usePromptSourceStore.getState();
                await saveUserPreferences({ config, webdav, promptSources: { sourceVisibility, schedule } });
                errorNotifiedRef.current = false;
            }
        } catch (error) {
            if (!errorNotifiedRef.current) {
                message.error(error instanceof Error ? error.message : "偏好保存失败");
                errorNotifiedRef.current = true;
            }
            dirtyRef.current = true;
        } finally {
            savingRef.current = false;
            if (dirtyRef.current && !timerRef.current) {
                timerRef.current = window.setTimeout(() => {
                    timerRef.current = null;
                    void flushSave();
                }, SAVE_RETRY_DELAY_MS);
            }
        }
    }
}
