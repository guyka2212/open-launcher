# Open Launcher — Build Plan (for approval)

Status: **draft, waiting for OK**. Nothing has been scaffolded yet.

## 0. Environment check (done)

| Tool | Found |
|---|---|
| Node | v24.19.0 |
| pnpm | **missing** — will enable via `corepack enable pnpm` (ships with Node, no install) |
| Rust / cargo | 1.100.0 |
| git | 2.55 (folder is not a git repo yet — I'll `git init`) |
| Turso CLI (WSL `Fedoralinux-44`) | v1.0.34 at `~/.turso/turso` — only on PATH in a login shell, so commands must be `wsl -d Fedoralinux-44 -- bash -lc "turso ..."` |
| Branding zip | `branding/` with icon.svg, icon-32…1024.png, icon.ico, logo-dark.svg/png → will extract to `assets/branding/` |

## 1. Folder structure

```
open-launcher/
├─ apps/
│  ├─ api/                         Hono on Cloudflare Workers
│  │  ├─ src/
│  │  │  ├─ index.ts               app + scheduled() cron handler
│  │  │  ├─ env.ts                 typed bindings / env (zod-checked)
│  │  │  ├─ db.ts                  libsql client + drizzle per request
│  │  │  ├─ middleware/            auth (JWT), rateLimit, errors, cors
│  │  │  ├─ lib/                   jwt, crypto, github-release, markdown, ids, pagination
│  │  │  ├─ routes/                auth, store, games, creator, library, collections,
│  │  │  │                         social, reviews, friends, notifications, reports, admin
│  │  │  ├─ services/              business logic (release lock, notifications, stats)
│  │  │  └─ jobs/                  cron: release notifier, popularity, stats rollup
│  │  ├─ test/                     vitest (github parsing, release lock, permissions…)
│  │  ├─ wrangler.toml
│  │  └─ .env.example / .dev.vars.example
│  └─ desktop/                     Tauri 2 + React + TS + Vite + Tailwind
│     ├─ src/
│     │  ├─ app/                   router, providers, layout shell (top nav, status bar)
│     │  ├─ features/              store, game, library, collections, downloads, community,
│     │  │                         profile, creator, admin, settings, auth
│     │  ├─ components/            UI kit (Button, Card, Carousel, Tabs, Modal…), Lucide icons
│     │  ├─ lib/                   api client, query client, tauri bridges, format
│     │  └─ i18n/                  en.json, he.json (RTL)
│     └─ src-tauri/
│        ├─ src/
│        │  ├─ main.rs / lib.rs
│        │  ├─ auth.rs             loopback OAuth + OS keychain (keyring crate)
│        │  ├─ downloads.rs        queue, pause/resume (HTTP Range), speed/ETA, bandwidth cap
│        │  ├─ install.rs          sha256 verify, zip / tar.gz extract, chmod AppImage, disk space
│        │  ├─ launcher.rs         spawn game, track process → playtime sessions
│        │  ├─ cache.rs            local SQLite (offline library + installed games)
│        │  └─ tray.rs
│        ├─ icons/                 generated from assets/branding via `tauri icon`
│        └─ tauri.conf.json        updater → GitHub Releases
├─ packages/
│  ├─ shared/                      zod schemas + TS types used by API and desktop
│  │  └─ src/ (schemas/*, constants: preset tags, OS detection rules, limits)
│  └─ db/                          Drizzle schema, migrations, seed
│     ├─ src/schema/*.ts
│     ├─ migrations/               generated SQL + hand-written FTS5 migration
│     ├─ seed.ts
│     └─ drizzle.config.ts
├─ assets/branding/
├─ docs/                           publishing-guide.md, architecture.md, deploy.md
├─ .github/                        workflows (ci.yml, release.yml), issue/PR templates
├─ LICENSE (MIT), README.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md
├─ pnpm-workspace.yaml, package.json, tsconfig.base.json, eslint + prettier config
└─ .gitignore (.env, .dev.vars, target/, node_modules/, dist/)
```

## 2. Key design decisions

- **IDs:** text, random (ULID-style, sortable). **Times:** integer Unix ms.
- **Desktop login (no secrets in app):** app starts a loopback listener on `127.0.0.1:<random port>`, opens the browser to `API /v1/auth/github/start?redirect_port=…&code_challenge=…` (PKCE). API does GitHub OAuth, then redirects to the loopback URL with a one-time code. App exchanges code + verifier at `POST /v1/auth/token` → access JWT (15 min) + refresh token (30 days, rotated on each use, reuse detection revokes the whole family). Both stored in the OS keychain.
- **GitHub token:** used only server-side during login, not stored. Release lookups use a server-side GitHub token (optional, raises rate limit).
- **Release lock:** download URLs only come from `GET /v1/games/:id/download`, which refuses when `release_at > now` or the game isn't published. Store/game endpoints never include asset URLs.
- **Rate limits:** fixed-window counters in a `rate_limits` table (works locally and in tests, no paid service). Login 10/min/IP, uploads 30/h/user, reviews 5/h/user, reports 10/h/user.
- **Cron (Workers Cron Triggers, free):** every 5 min → notify wishlisters of newly released games, notify followers of new versions; hourly → popularity score; daily → stats rollup.
- **Search:** FTS5 virtual table `games_fts` (title, short description, tag names) kept in sync by triggers. I'll verify FTS5 works on your Turso DB in phase 1; if not, `LIKE` fallback behind the same service function.
- **Markdown:** rendered in the app with `react-markdown` + `rehype-sanitize`, raw HTML disabled.
- **Counters** (downloads, wishlists, review score…) are denormalized on `games` for fast browsing and kept in sync in the same transaction.

## 3. Database schema

All tables in `packages/db/src/schema`. `PK` = primary key, `FK` = foreign key (ON DELETE CASCADE unless noted).

### Accounts & auth
**users** — `id PK`, `username UNIQUE` (GitHub login, lowercased index), `display_name`, `avatar_url`, `bio`, `role` (user|admin, default user), `is_banned`, `ban_reason`, `banned_at`, `last_seen_at`, `current_game_id FK→games NULL` (what they're playing), `presence_updated_at`, `created_at`, `updated_at`

**oauth_accounts** — `id PK`, `user_id FK`, `provider` ('github'), `provider_account_id`, `provider_username`, `created_at` · UNIQUE(provider, provider_account_id)

**auth_codes** (desktop login handoff) — `code_hash PK`, `user_id FK`, `code_challenge`, `redirect_port`, `expires_at`, `used_at`

**oauth_states** — `state PK`, `code_challenge`, `redirect_port`, `expires_at`

**refresh_tokens** — `id PK`, `user_id FK`, `token_hash UNIQUE`, `family_id`, `expires_at`, `revoked_at`, `replaced_by`, `user_agent`, `created_at` · idx(user_id), idx(family_id)

### Games
**games** — `id PK`, `slug UNIQUE`, `owner_id FK→users`, `title`, `short_description` (≤300), `description_md`, `genre`, `age_rating` (everyone|teen|mature), `status` (draft|published|unlisted), `release_at` (NULL = now on publish), `published_at`, `platforms_windows/linux/macos` (bool), `languages` (JSON array), `sys_req` (JSON: {min, rec} × {os,cpu,ram,gpu,storage}), `website_url`, `discord_url`, `source_url`, `trailer_youtube_id`, `current_version_id FK→game_versions NULL`, `is_hidden` (admin), `hidden_reason`, `featured_rank NULL`, counters: `download_count`, `wishlist_count`, `follower_count`, `view_count`, `review_positive`, `review_total`, `total_playtime_minutes`, `popularity_score`, `release_notified_at`, `created_at`, `updated_at`
· idx(status, is_hidden, release_at) · idx(popularity_score) · idx(owner_id) · idx(title COLLATE NOCASE) · idx(featured_rank) · idx(review_positive*1.0/review_total via stored `rating_score` column)

**game_media** — `id PK`, `game_id FK`, `type` (cover|header|screenshot|trailer), `url`, `storage_key`, `width`, `height`, `sort_order` · idx(game_id, type, sort_order)

**tags** — `id PK`, `slug UNIQUE`, `name`, `is_preset` · **game_tags** — `game_id FK`, `tag_id FK`, PK(game_id, tag_id), idx(tag_id, game_id). Limits (20 total, ≤5 custom) enforced in zod + service.

**game_versions** — `id PK`, `game_id FK`, `version` (from release tag), `github_url` (as pasted), `github_owner`, `github_repo`, `github_release_id`, `github_tag`, `patch_notes_md`, `release_at`, `created_at`, `notified_at` · idx(game_id, created_at) · UNIQUE(game_id, github_release_id)

**version_assets** — `id PK`, `version_id FK`, `os` (windows|linux|macos), `file_name`, `size_bytes`, `download_url`, `sha256 NULL`, `archive_type` (zip|tar.gz|exe|msi|appimage|dmg|raw), `launch_executable` (relative path inside the extracted folder) · UNIQUE(version_id, os)

### Library & collections
**library_entries** — `user_id FK`, `game_id FK`, PK(user_id, game_id), `added_at`, `favorite`, `hidden`, `playtime_minutes`, `last_played_at`, `auto_update` (auto|ask|never) · idx(user_id, last_played_at)

**play_sessions** — `id PK` (generated by the desktop app → idempotent sync), `user_id FK`, `game_id FK`, `started_at`, `ended_at`, `minutes` · idx(game_id, started_at)

**collections** — `id PK`, `user_id FK`, `name`, `description`, `is_public`, `share_slug UNIQUE`, `sort_order`, `copied_from_id NULL`, `created_at`, `updated_at` · idx(user_id, sort_order)

**collection_games** — `collection_id FK`, `game_id FK`, PK(both), `sort_order`, `added_at`

### Social
**wishlists** — PK(user_id, game_id), `created_at`, `notified_at` · idx(game_id)
**follows_games** — PK(user_id, game_id), `created_at` · idx(game_id)
**follows_developers** — PK(follower_id, developer_id), `created_at` · idx(developer_id)
**profile_showcase** — PK(user_id, game_id), `sort_order` (favorite games on profile)

**reviews** — `id PK`, `game_id FK`, `user_id FK`, `is_positive`, `body`, `playtime_at_review`, `helpful_count`, `unhelpful_count`, `is_hidden`, `created_at`, `updated_at` · UNIQUE(game_id, user_id) · idx(game_id, created_at) · idx(user_id)
**review_votes** — PK(review_id, user_id), `helpful` (bool), `created_at`
**review_replies** — `review_id PK FK` (one per review), `author_id FK`, `body`, `created_at`, `updated_at`

**friendships** — `id PK`, `user_low_id`, `user_high_id` (ordered pair → UNIQUE), `requester_id`, `status` (pending|accepted|blocked), `created_at`, `responded_at` · idx(user_low_id), idx(user_high_id)

**news_posts** — `id PK`, `game_id FK`, `author_id FK`, `title`, `body_md`, `is_hidden`, `created_at`, `updated_at` · idx(game_id, created_at)

**notifications** — `id PK`, `user_id FK`, `type` (game_released|game_updated|friend_request|friend_accepted|review_reply|news), `actor_id NULL`, `game_id NULL`, `ref_id NULL`, `data` JSON, `read_at`, `created_at` · idx(user_id, read_at, created_at)

### Moderation, stats, infra
**reports** — `id PK`, `reporter_id FK`, `target_type` (game|review|user), `target_id`, `reason` (spam|malware|inappropriate|copyright|other), `details`, `status` (open|resolved|dismissed), `resolved_by NULL`, `resolution_note`, `resolved_at`, `created_at` · idx(status, created_at) · UNIQUE(reporter_id, target_type, target_id) while open

**admin_actions** — `id PK`, `admin_id FK`, `action`, `target_type`, `target_id`, `reason`, `created_at`

**game_stats_daily** — PK(game_id, day 'YYYY-MM-DD'), `views`, `downloads`, `wishlists`, `followers`, `playtime_minutes`, `reviews_positive`, `reviews_negative`

**rate_limits** — PK(key, window_start), `count`

**games_fts** — FTS5 virtual table (`title`, `short_description`, `tags`), content synced by triggers on games / game_tags.

### Reserved for the optional phase (not created now; schema leaves room)
`achievements`, `user_achievements`, `game_api_keys` (achievements SDK), `cloud_saves`, `chat_messages`, `bundles`, `bundle_games` — all hang off `games.id` / `users.id`, so no changes to the tables above are needed.

## 4. API routes (prefix `/v1`)

Legend: 🔓 public · 🔑 signed in · 👤 owner of the game · 🛡 admin · ⏱ rate-limited

### Auth
| Method | Path | |
|---|---|---|
| GET | /auth/github/start | 🔓⏱ begin OAuth (PKCE challenge + loopback port) |
| GET | /auth/github/callback | 🔓 GitHub redirect → loopback with one-time code |
| POST | /auth/token | 🔓⏱ code + verifier → access + refresh |
| POST | /auth/refresh | 🔓 rotate refresh token |
| POST | /auth/logout | 🔑 revoke refresh family |
| GET | /me | 🔑 current user |

### Store (read)
| GET | /store/home | featured, new, coming soon, popular week, top rated, tags |
|---|---|---|
| GET | /games | search + filters (`q, tags[], platform, release=released\|upcoming, minRating, sort, cursor`) |
| GET | /games/suggest?q= | instant search (top 8) |
| GET | /games/:slug | full page data (no download URLs) |
| GET | /games/:id/related | "More like this" |
| GET | /games/:id/reviews · /news · /versions | paginated |
| GET | /games/:id/download?os= | 🔑 **release lock enforced**; returns asset + sha256, counts download |
| POST | /games/:id/view | counts a page view (deduped per user/day) |
| GET | /tags | preset + popular tags |
| GET | /developers/:username | developer page |

### Creator (👤 unless noted)
| POST | /creator/github/inspect | 🔑⏱ parse link, fetch release, return assets + OS guesses |
|---|---|---|
| GET | /creator/games | 🔑 my games |
| POST | /creator/games | 🔑 create draft |
| GET/PATCH/DELETE | /creator/games/:id | edit any field |
| POST | /creator/games/:id/publish · /unlist · /unpublish | status changes (validation: ≥3 screenshots, cover, header, ≥1 version) |
| POST | /creator/games/:id/media | ⏱ upload image (storage decided in phase 3) |
| PATCH | /creator/games/:id/media/order | reorder screenshots |
| DELETE | /creator/games/:id/media/:mediaId | |
| POST | /creator/games/:id/versions | new version from GitHub link + asset mapping + patch notes |
| PATCH/DELETE | /creator/games/:id/versions/:vid | |
| POST/PATCH/DELETE | /creator/games/:id/news[/:postId] | announcements |
| GET | /creator/games/:id/stats?days=30 | daily series + totals |

### Library & collections (🔑)
| GET | /library | entries + game summaries |
|---|---|---|
| PUT/DELETE | /library/:gameId | Get / remove |
| PATCH | /library/:gameId | favorite, hidden, auto_update |
| POST | /library/playtime | batch of play sessions (idempotent) |
| POST | /library/updates | installed {gameId, versionId}[] → available updates |
| GET/POST | /collections | |
| PATCH/DELETE | /collections/:id | rename, privacy, reorder |
| PUT | /collections/:id/games | set ordered game list (add/remove/reorder) |
| GET | /c/:shareSlug | 🔓 public collection |
| POST | /c/:shareSlug/copy | copy into my library |

### Social (🔑)
| PUT/DELETE | /games/:id/wishlist · /games/:id/follow · /developers/:id/follow | |
|---|---|---|
| GET | /wishlist | |
| POST | /games/:id/reviews | ⏱ only if game in library |
| PATCH/DELETE | /reviews/:id | author |
| PUT | /reviews/:id/vote | helpful / not helpful |
| PUT/DELETE | /reviews/:id/reply | 👤 game owner, one reply |
| GET | /users/:username | 🔓 profile |
| PATCH | /me/profile | display name, bio, showcase |
| POST | /me/presence | heartbeat + current game |
| GET | /friends · /friends/requests | |
| POST | /friends/requests | send |
| POST | /friends/requests/:id/accept · /decline | |
| DELETE | /friends/:userId | |
| GET | /feed | followed games' news, friends' reviews |
| GET | /notifications · POST /notifications/read | |
| POST | /reports | ⏱ |

### Admin (🛡)
| GET | /admin/reports | queue (filter by status/type) |
|---|---|---|
| POST | /admin/reports/:id/resolve | |
| POST | /admin/games/:id/hide · /unhide · /feature | |
| POST | /admin/reviews/:id/hide · /unhide | |
| POST | /admin/users/:id/ban · /unban | |
| GET | /admin/actions | audit log |

## 5. Android app (added)

A Steam-mobile-style companion app, built with **Tauri 2's Android target from the same `apps/desktop` project**, so it reuses the React UI, API client, i18n and theme. Layouts switch to a bottom tab bar (Store, Library, Community, Notifications, Profile) on narrow screens.

- Browse the store, search, game pages, wishlist, follow, reviews.
- Full library management: Get / remove games, favorites, hide, collections (create, reorder, share, copy public ones).
- Friends, profiles, activity feed, notifications.
- **Remote install:** pick one of your PCs and queue "Install on my PC". The desktop launcher picks it up the next time it checks in.
- **Android games:** creators can also attach an `.apk` to a release (`android` platform). The Android app downloads it, checks its SHA-256 and passes it to Android's installer.
- Sign-in uses the same PKCE flow with an app deep link (`openlauncher://auth`) instead of a loopback port. Tokens are kept in Android Keystore-backed storage.

Schema additions for this (included in Phase 1 so nothing has to be migrated later):
- `games.platforms_android` (bool); `version_assets.os` also accepts `android` (with `.apk` → Android auto-detection).
- **devices** — `id PK`, `user_id FK`, `name`, `platform` (windows|linux|macos|android), `last_seen_at`, `created_at`
- **remote_installs** — `id PK`, `user_id FK`, `device_id FK`, `game_id FK`, `status` (pending|started|done|failed|cancelled), `created_at`, `updated_at` · idx(device_id, status)

New routes: `GET/POST/DELETE /me/devices`, `POST /remote-installs`, `GET /remote-installs?device=`, `PATCH /remote-installs/:id`.

## 6. Build order (updated)

1. Monorepo, Turso, schema + migrations + seed, API skeleton with GitHub login
2. Store: home, search, filters, game page
3. Publish flow, image uploads, GitHub release parsing, release date / coming soon / wishlist
4. Library, collections, downloads, install, launch, playtime, uninstall/verify
5. Game updates, creator dashboard and stats, news
6. Profiles, friends, reviews, notifications, activity feed
7. Admin and moderation, settings, tray, offline mode, launcher self-update, Hebrew/RTL
8. **Android app** (Tauri 2 Android: mobile layouts, deep-link login, library, social, remote install, APK games)
9. Open-source polish: README, docs, CI, release workflow (desktop installers **+ signed Android APK**)
10. (Optional) Achievements SDK, cloud saves, chat

## 7. Things you'll need to do (I'll prompt at the right phase)

1. **Phase 1:** create a GitHub OAuth App (free) — callback `http://127.0.0.1:8787/v1/auth/github/callback` for dev. Put client id/secret in `apps/api/.dev.vars`. Run `turso auth login` in WSL (it opens a browser).
2. **Phase 3:** choose image storage. Options I'll present then: Cloudflare R2 (10 GB free, but Cloudflare asks for a card to enable R2), Cloudinary free tier, or storing images in Turso/GitHub. No decision needed now.
3. **Deploy:** a free Cloudflare account for Workers (local dev uses `wrangler dev`, no account needed).
