import { useEffect } from "react";

import { getCurrentUser } from "@/services/api/account";
import { useUserStore } from "@/stores/use-user-store";

export function AuthSessionInit() {
    const setUser = useUserStore((state) => state.setUser);
    const setReady = useUserStore((state) => state.setReady);

    useEffect(() => {
        let cancelled = false;
        void getCurrentUser()
            .then((user) => {
                if (!cancelled) setUser(user);
            })
            .catch(() => undefined)
            .finally(() => {
                if (!cancelled) setReady();
            });
        return () => {
            cancelled = true;
        };
    }, [setReady, setUser]);

    return null;
}
