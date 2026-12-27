---
title: Development
summary: Set up a checkout, run the checks and find the place for a change.
type: how-to
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Development

You can change and test almost everything without a Hue bridge, because the tests run against a made-up one.

## Set up

You need Bun, and Node for the tests that run code the way the server does. It was last checked with Bun 1.4.5 and Node 26.

```bash
bun install
bun install --cwd web
```

_Listing 1. The root and `web/` have their own packages. The first is the server, the second is the page._

Everything below runs from the root of the repository.

## Run the checks

Run all three before you open a pull request.

```bash
bun test
bun run typecheck
bun run web:build
```

_Listing 2. The checks. The last one also checks the page's types. None of them contacts a bridge or changes a light._

GitHub runs the same three on Linux for every pull request and every push to `main`, as set up in `.github/workflows/ci.yml`. A change to the recipe description or its generator also runs `.github/workflows/contracts.yml`. It has no bridge and no secrets, so how a change looks on real lamps is still yours to check. It takes its Bun and Node versions from that file, so change them there and in [Set up](#set-up) together.

The certificate tests make their own certificates with `openssl`, and any version will do. Two other tests open a real DTLS link and need OpenSSL 3 or newer. macOS has LibreSSL, so they are skipped until you install OpenSSL, for example with Homebrew. For a change to `scripts/deploy.sh`, also run `shellcheck` on it.

## Work on the page

`bun run web:dev` serves the page at `http://127.0.0.1:5173` and reloads as you edit. It passes API calls to a server on port 4527, so run `bun run serve` next to it.

> [!CAUTION]
> That server controls your real lights. A click in the development page is a click in your house.

Each screen is a component in `web/src/components/`, and `web/src/App.vue` only picks the one to show. The rules behind the controls are in `web/src/lib/` and need no browser, so put a new rule there, where a test can reach it.

The page uses plain CSS and native controls. Please keep it free of CSS frameworks and component libraries.

## Find the place for a change

Most changes touch one source file, its test and one page of documentation.

| To change | Start in | Then update |
| --- | --- | --- |
| What a sentence does | `src/command.ts` | `test/command.test.ts`, [command line](../../topics/cli/README.md) |
| An effect | `src/animate.ts` | `test/animate.test.ts`, [scenes and effects](../../topics/scenes-and-effects/README.md) |
| What may move a lamp, and what ends when | `src/lamp-owner.ts` | `test/lamp-owner.test.ts`, [how it works](../../topics/architecture/README.md) |
| What a Space does, and its undo | `src/space-mode.ts`, `src/space-undo.ts` | `test/space-mode.test.ts`, `test/web-api.test.ts`, [Spaces](../../topics/spaces/README.md) |
| How a lamp signals | `src/signal.ts` | `test/signal.test.ts`, [scenes and effects](../../topics/scenes-and-effects/README.md#signal-with-a-lamp) |
| What an agent or a script can ask for | `src/hue-control.ts`, `src/direct-control.ts`, `src/server-client.ts` | `test/hue-control.test.ts`, [MCP server](../../topics/mcp/README.md) |
| A light pattern | `src/spatial-shaders.ts` | `test/spatial-shaders.test.ts`, [light patterns](../../topics/light-patterns/README.md) |
| What a pattern recipe can hold | `spec/recipe.graphql` | [The steps below](#change-what-a-recipe-can-hold) |
| How a recipe moves, and the flash limit | `src/spatial-recipes.ts` | `test/spatial-recipes.test.ts`, [light patterns](../../topics/light-patterns/README.md) |
| A route | `src/web-api.ts` | `test/web-api.test.ts`, [HTTP API](../../topics/http-api/README.md) |
| Who may call the API | `src/request-guard.ts` | `test/request-guard.test.ts`, [HTTP API](../../topics/http-api/README.md) |
| A line of CLI output | `src/messages.ts`, `schemas/` | `test/cli-contract.test.ts`, [command line](../../topics/cli/README.md) |
| How a screen looks | `web/src/components/` | [Web app](../../topics/web-app/README.md) and its screenshots |
| When a control may write, and what the page shows meanwhile | `web/src/lib/house-store.ts` | `test/house-store.test.ts`, [web app](../../topics/web-app/README.md) |

_Table 1. Where to start. The server and the page share `src/spatial-shaders.ts` and `src/spatial-recipes.ts`, so a pattern looks the same in both, and `src/space-match.ts`, so they agree on whether the house matches a Space._

A new pattern has to pass the flash limit: no more than three flashes in any second, at every speed. [How Better Hue Lights works](../../topics/architecture/README.md) explains the layers behind this table.

## Change what a recipe can hold

The types and checks of a pattern recipe are generated, so never edit `src/generated/` by hand. This is the only task that needs [Rust](https://rustup.rs). `tools/recipe-contract/rust-toolchain.toml` names the version, and rustup installs it by itself.

1. Change `spec/recipe.graphql`. Every number needs `@range`, every text `@pattern` and every list `@length`, and the generator refuses a field without one.
2. Write the three files again with `bun run contracts:generate`.
3. Run the checks. For a new kind of layer, `bun run typecheck` now fails in `src/spatial-recipes.ts` until you say how the layer moves.
4. Commit the description and the generated files together. `bun run contracts:check` says whether they match, and GitHub runs it too.

The first run builds the generator, so it takes longer than the next ones.

## Write the test first

Watch a new test fail before you make it pass. Tests use no real network, no real bridge and no waiting: pass in the clock and the bridge, as `test/support/` does. Name a test after what the person or the caller gets. `bunfig.toml` loads `test/support/no-real-home.ts` first, which hides your own keys and web server from every test.

When behavior changes, update the topic's page and its `test-plan.md` in the same change. A test plan row links a promise to the exact name of its test, so rename both together.
