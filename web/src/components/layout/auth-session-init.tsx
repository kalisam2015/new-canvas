import { useEffect } from "react";

import { getCurrentUser } from "@/services/api/account";
import { useConfigStore } from "@/stores/use-config-store";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";
import { useUserStore } from "@/stores/use-user-store";

export function AuthSessionInit() {
    const setUser = useUserStore((state) => state.setUser);
    const setReady = useUserStore((state) => state.setReady);
    const applyConfigPreferences = useConfigStore((state) => state.applyPreferences);
    const applyPromptPreferences = usePromptSourceStore((state) => state.applyPreferences);

    useEffect(() => {
        let cancelled = false;
        void getCurrentUser()
            .then((session) => {
                if (cancelled || !session) return;
                setUser(session.user);
                if (session.preferences) {
                    applyConfigPreferences(session.preferences.config, session.preferences.webdav);
                    applyPromptPreferences(session.preferences.promptSources);
                }
            })
            .catch(() => undefined)
            .finally(() => {
                if (!cancelled) setReady();
            });
        return () => {
            cancelled = true;
        };
    }, [applyConfigPreferences, applyPromptPreferences, setReady, setUser]);

    return null;
}
