import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import UserLayout from "@/layouts/user-layout";
import AdminLayout from "@/layouts/admin-layout";
import AssetsPage from "@/pages/assets";
import CanvasPage from "@/pages/canvas";
import CanvasProjectPage from "@/pages/canvas/project";
import ConfigPage from "@/pages/config";
import HomePage from "@/pages/home";
import ImagePage from "@/pages/image";
import NotFound from "@/pages/not-found";
import PromptsPage from "@/pages/prompts";
import VideoPage from "@/pages/video";
import UsagePage from "@/pages/usage";
import AdminUsersPage from "@/pages/admin/users";
import AdminBillingPage from "@/pages/admin/billing";
import AdminChannelsPage from "@/pages/admin/channels";
import AdminConsumptionPage from "@/pages/admin/consumption";
import AdminAuditPage from "@/pages/admin/audit";
import AdminSettingsPage from "@/pages/admin/settings";
import AdminPromptsPage from "@/pages/admin/prompts";
import AdminSystemPromptsPage from "@/pages/admin/system-prompts";
import SetupPage from "@/pages/setup";
import { SetupGate } from "@/components/layout/setup-gate";
import { AuthRouteGuard } from "@/components/layout/auth-route-guard";

export const router = createBrowserRouter([
    {
        element: <SetupGate><Outlet /></SetupGate>,
        children: [
            { path: "/setup", element: <SetupPage /> },
            { element: <UserLayout><AnalyticsTracker /><Outlet /></UserLayout>, children: [
                { path: "/", element: <HomePage /> },
                { element: <AuthRouteGuard><Outlet /></AuthRouteGuard>, children: [
                    { path: "/image", element: <ImagePage /> },
                    { path: "/video", element: <VideoPage /> },
                    { path: "/assets", element: <AssetsPage /> },
                    { path: "/prompts", element: <PromptsPage /> },
                    { path: "/canvas", element: <CanvasPage /> },
                    { path: "/canvas/:id", element: <CanvasProjectPage /> },
                    { path: "/config", element: <ConfigPage /> },
                    { path: "/usage", element: <UsagePage /> },
                    { element: <AdminLayout />, children: [
                        { path: "/admin", element: <Navigate to="/admin/users" replace /> },
                        { path: "/admin/users", element: <AdminUsersPage /> },
                        { path: "/admin/billing", element: <AdminBillingPage /> },
                        { path: "/admin/channels", element: <AdminChannelsPage /> },
                        { path: "/admin/consumption", element: <AdminConsumptionPage /> },
                        { path: "/admin/prompts", element: <AdminPromptsPage /> },
                        { path: "/admin/system-prompts", element: <AdminSystemPromptsPage /> },
                        { path: "/admin/audit", element: <AdminAuditPage /> },
                        { path: "/admin/settings", element: <AdminSettingsPage /> },
                    ] },
                ] },
            ] },
        ],
    },
    { path: "*", element: <NotFound /> },
]);
