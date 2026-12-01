import { createHashRouter, Navigate } from "react-router";
import { Layout } from "./Layout";
import { StoreLayout } from "../features/store/StoreLayout";
import { HomePage } from "../features/store/HomePage";
import { BrowsePage } from "../features/store/BrowsePage";
import { GamePage } from "../features/store/GamePage";
import { DeveloperPage } from "../features/store/DeveloperPage";
import { LibraryLayout } from "../features/library/LibraryLayout";
import { CollectionPage, LibraryGame, LibraryHome, SharedCollectionPage } from "../features/library/LibraryPages";
import { DownloadsPage } from "../features/downloads/DownloadsPage";
import { CommunityPage } from "../features/community/CommunityPage";
import { ProfilePage } from "../features/community/ProfilePage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { AdminPage } from "../features/admin/AdminPage";
import { CreatorHome } from "../features/creator/CreatorHome";
import { CreatorGamePage } from "../features/creator/CreatorGamePage";
import { StorePageTab } from "../features/creator/StorePageTab";
import { ImagesTab } from "../features/creator/ImagesTab";
import { VersionsTab } from "../features/creator/VersionsTab";
import { NewsTab, StatsTab } from "../features/creator/NewsStatsTabs";
import { AchievementsTab } from "../features/creator/AchievementsTab";

// Hash routing works the same in the Tauri webview and a plain browser, with no server rewrites.
export const router = createHashRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/store" replace /> },
      {
        path: "store",
        element: <StoreLayout />,
        children: [
          { index: true, element: <HomePage /> },
          { path: "browse", element: <BrowsePage /> },
          { path: "game/:slug", element: <GamePage /> },
          { path: "developer/:username", element: <DeveloperPage /> },
        ],
      },
      { path: "creator", element: <CreatorHome /> },
      {
        path: "creator/games/:id",
        element: <CreatorGamePage />,
        children: [
          { index: true, element: <StorePageTab /> },
          { path: "images", element: <ImagesTab /> },
          { path: "versions", element: <VersionsTab /> },
          { path: "news", element: <NewsTab /> },
          { path: "achievements", element: <AchievementsTab /> },
          { path: "stats", element: <StatsTab /> },
        ],
      },
      {
        path: "library",
        element: <LibraryLayout />,
        children: [
          { index: true, element: <LibraryHome /> },
          { path: "game/:gameId", element: <LibraryGame /> },
          { path: "collection/:id", element: <CollectionPage /> },
        ],
      },
      { path: "collection/:slug", element: <SharedCollectionPage /> },
      { path: "community", element: <CommunityPage /> },
      { path: "community/:tab", element: <CommunityPage /> },
      { path: "profile/:username", element: <ProfilePage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "admin", element: <AdminPage /> },
      { path: "admin/:tab", element: <AdminPage /> },
      { path: "downloads", element: <DownloadsPage /> },
      { path: "*", element: <Navigate to="/store" replace /> },
    ],
  },
]);
