import type { MouseEvent } from "react";
import { useCallback } from "react";
import { useNavigate } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";

export function useAuthNavigation() {
    const navigate = useNavigate();
    const ready = useUserStore((state) => state.ready);
    const user = useUserStore((state) => state.user);
    const openAuthDialog = useUserStore((state) => state.openAuthDialog);

    const requestLogin = useCallback(() => {
        if (!ready) return;
        openAuthDialog();
    }, [openAuthDialog, ready]);

    const go = useCallback(
        (path: string) => {
            if (path === "/" || user) {
                navigate(path);
                return;
            }
            requestLogin();
        },
        [navigate, requestLogin, user],
    );

    const guardLinkClick = useCallback(
        (event: MouseEvent<HTMLAnchorElement>, path: string) => {
            if (path === "/" || user) return false;
            event.preventDefault();
            requestLogin();
            return true;
        },
        [requestLogin, user],
    );

    return { go, guardLinkClick };
}
