import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  CollectionView,
  LibraryItem,
  DeveloperPage,
  GameCard,
  GameDetail,
  GameSearchQuery,
  NewsView,
  Page,
  ReviewView,
  StoreHome,
  SuggestItem,
  TagWithCount,
  VersionView,
} from "@open-launcher/shared";
import { api } from "./api";

export const useStoreHome = () => useQuery({ queryKey: ["store", "home"], queryFn: () => api<StoreHome>("/store/home") });

export const useTags = () =>
  useQuery({ queryKey: ["tags"], queryFn: () => api<TagWithCount[]>("/tags"), staleTime: 5 * 60_000 });

export const useGameSearch = (q: Omit<GameSearchQuery, "cursor">) =>
  useInfiniteQuery({
    queryKey: ["games", "search", q],
    queryFn: ({ pageParam, signal }) =>
      api<Page<GameCard>>("/games", { query: { ...q, cursor: pageParam ?? undefined } as never, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });

export const useSuggest = (q: string) =>
  useQuery({
    queryKey: ["games", "suggest", q],
    queryFn: ({ signal }) => api<SuggestItem[]>("/games/suggest", { query: { q }, signal }),
    enabled: q.trim().length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

export const useGame = (slug: string) =>
  useQuery({ queryKey: ["game", slug], queryFn: () => api<GameDetail>(`/games/${encodeURIComponent(slug)}`) });

export const useRelated = (id: string | undefined) =>
  useQuery({
    queryKey: ["game", id, "related"],
    queryFn: () => api<GameCard[]>(`/games/${id}/related`),
    enabled: !!id,
  });

export const useReviews = (id: string | undefined, sort: "helpful" | "recent", filter: "all" | "positive" | "negative") =>
  useInfiniteQuery({
    queryKey: ["game", id, "reviews", sort, filter],
    queryFn: ({ pageParam }) =>
      api<Page<ReviewView>>(`/games/${id}/reviews`, { query: { sort, filter, cursor: pageParam ?? undefined } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!id,
    placeholderData: keepPreviousData,
  });

export const useNews = (id: string | undefined) =>
  useQuery({
    queryKey: ["game", id, "news"],
    queryFn: () => api<Page<NewsView>>(`/games/${id}/news`, { query: { limit: 5 } }),
    enabled: !!id,
  });

export const useVersions = (id: string | undefined) =>
  useQuery({ queryKey: ["game", id, "versions"], queryFn: () => api<VersionView[]>(`/games/${id}/versions`), enabled: !!id });

export const useDeveloper = (username: string) =>
  useQuery({ queryKey: ["developer", username], queryFn: () => api<DeveloperPage>(`/developers/${encodeURIComponent(username)}`) });

export const useLibrary = (enabled = true) =>
  useQuery({ queryKey: ["library"], queryFn: () => api<LibraryItem[]>("/library"), enabled });

export const useCollections = (enabled = true) =>
  useQuery({ queryKey: ["collections"], queryFn: () => api<CollectionView[]>("/collections"), enabled });

export const useWishlist = (enabled = true) =>
  useQuery({ queryKey: ["wishlist"], queryFn: () => api<GameCard[]>("/wishlist"), enabled });
