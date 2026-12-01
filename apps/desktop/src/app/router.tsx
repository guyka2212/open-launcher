import { createHashRouter, Navigate } from "react-router";
import { Layout } from "./Layout";
import { StoreLayout } from "../features/store/StoreLayout";
import { HomePage } from "../features/store/HomePage";
import { BrowsePage } from "../features/store/BrowsePage";
import { GamePage } from "../features/store/GamePage";
import { DeveloperPage } from "../features/store/DeveloperPage";
import { Soon } from "../features/Soon";
import { CreatorHome } from "../features/creator/CreatorHome";
import { CreatorGamePage } from "../features/creator/CreatorGamePage";
import { StorePageTab } from "../features/creator/StorePageTab";
import { ImagesTab } from "../features/creator/ImagesTab";
import { VersionsTab } from "../features/creator/VersionsTab";
import { NewsTab, StatsTab } from "../features/creator/NewsStatsTabs";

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
          { path: "stats", element: <StatsTab /> },
        ],
      },
      { path: "library", element: <Soon area="library" /> },
      { path: "community", element: <Soon area="community" /> },
      { path: "downloads", element: <Soon area="downloads" /> },
      { path: "*", element: <Navigate to="/store" replace /> },
    ],
  },
]);
