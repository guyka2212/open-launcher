# Contributing to Open Launcher

Thanks for helping! Bug reports, fixes, translations and features are all welcome.

## Getting started

1. Follow **Development setup** in the [README](README.md) to run the API and the app locally.
2. Create a branch, make your change, and add or update tests.
3. Run the checks before opening a pull request:

```powershell
pnpm typecheck
pnpm lint
pnpm test
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

CI runs the same checks on every pull request.

## Where things live

- API routes: `apps/api/src/routes`, business logic in `apps/api/src/services`, tests in `apps/api/test`.
- Database schema: `packages/db/src/schema`. After changing it, run `pnpm db:generate` to create a migration.
- Shared validation and types: `packages/shared/src`.
- App screens: `apps/desktop/src/features`; installing and launching games: `apps/desktop/src-tauri/src/games.rs`.

## Translations

UI text lives in `apps/desktop/src/i18n/<language>.json`. To add a language, copy `en.json`, translate the values (keep the `{{placeholders}}`), and register it in `apps/desktop/src/i18n/index.ts`. Right-to-left languages work out of the box: use `ms-`/`me-`/`start-`/`end-` classes instead of left/right.

## Guidelines

- Keep pull requests focused on one change.
- Validate every input on the server with zod; never trust the client.
- Write UI text that is short and plain.
