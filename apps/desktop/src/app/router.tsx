import { createHashRouter, Navigate } from "react-router";
import { Layout } from "./Layout";
import { StoreLayout } from "../features/store/StoreLayout";
import { HomePage } from "../features/store/HomePage";
import { BrowsePage } from "../features/store/BrowsePage";
import { GamePage } from "../features/store/GamePage";
import { DeveloperPage } from "../features/store/DeveloperPage";
import { Soon } from "../features/Soon";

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
      { path: "library", element: <Soon area="library" /> },
      { path: "community", element: <Soon area="community" /> },
      { path: "downloads", element: <Soon area="downloads" /> },
      { path: "*", element: <Navigate to="/store" replace /> },
    ],
  },
]);
