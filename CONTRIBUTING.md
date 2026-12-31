# Contributing

**English** · [Español](CONTRIBUTING.es.md)

Thanks for helping out. The project is young and many design decisions are still open, so for anything large, open an issue first and let's talk it through.

## Names

Rowly DB is the product. Khipu is the internal name of its engine, which is why crates, identifiers and settings keys start with `khipu`. Keep them that way. Everything the user sees says Rowly DB.

## The stack

Rowly DB is a [Tauri 2](https://v2.tauri.app/) app: a Rust backend and a WebView frontend. The frontend is Svelte 5 with SvelteKit and Vite, TypeScript, CodeMirror 6 for the editor and xterm.js for the terminal. The MySQL, MariaDB and PostgreSQL drivers use sqlx. The exact versions and where to read their docs are in [docs/map/STACK.md](docs/map/STACK.md).

The Rust workspace is split in three: `crates/engine` (parser, guard and dialects, with no Tauri and no driver), `crates/drivers/*` (one crate per database, on top of `crates/driver-core`) and `app/src-tauri` (the desktop shell and the IPC commands). The Svelte code is in `app/src/lib`. [ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit and where each kind of change goes.

## Getting started

Install the tools, then the system packages for your OS, then run the app.

You need Rust 1.85+ ([rustup](https://rustup.rs/)) and Node.js 20.19+ with npm. `app/package-lock.json` is committed: use `npm install`, not another package manager.

### System packages

Tauri draws the window with the system WebView, so it needs a few native libraries. The official list for each OS is [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/); this is the short version.

**Linux** (WebKitGTK 4.1 and GTK 3):

```bash
# Debian, Ubuntu
sudo apt install build-essential curl wget file libssl-dev libgtk-3-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev patchelf

# Fedora
sudo dnf install @development-tools curl wget file openssl-devel gtk3-devel \
  webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel patchelf

# Arch
sudo pacman -S --needed base-devel curl wget file openssl gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg xdotool patchelf
```

CI installs `libappindicator3-dev` instead of the Ayatana package because its Ubuntu runner still ships it; on a current distribution use the lines above.

**macOS:** the Xcode Command Line Tools, with `xcode-select --install`. Nothing else is needed.

**Windows:** the [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload, and Rust with the MSVC toolchain (`rustup default stable-msvc`). The WebView2 runtime ships with Windows 10 (1803 and later) and Windows 11; if yours does not have it, install the [Evergreen runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

### Run it

```bash
cargo build
cd app
npm install
npm run tauri dev
```

The first build compiles the whole workspace and takes several minutes.

### Where to start

Issues labelled [`good first issue`](https://github.com/anderson-andres-dev/rowly-db/labels/good%20first%20issue) are small and self-contained; [`help wanted`](https://github.com/anderson-andres-dev/rowly-db/labels/help%20wanted) ones are open to anyone. If you want to take one, say so in the issue. For something larger, open an issue first or start a thread in the [discussions](https://github.com/anderson-andres-dev/rowly-db/discussions), as said above.

If you change an engine, driver, generated SQL, analysis or execution, first read [SQL_ENGINE.md](SQL_ENGINE.md). It is the permanent quality contract: the S/A/G/D matrix, versions, real-server tests, gates and known gaps. Adding or changing a database engine, a version line or a verified release follows [ENGINE_GUIDE.md](ENGINE_GUIDE.md). Design notes are work plans and do not replace either.

## Workflow

`main` holds released versions and `develop` is where work comes together. Neither accepts direct pushes.

1. Branch off `develop` as `feature/<name>`.
2. Open a pull request into `develop`.
3. Wait for the `CI gate` check to pass. CI runs what your change touches; the plan is in the `Plan` job summary.
4. Once it is reviewed and tested in the app, it gets merged.

Before opening the pull request, run:

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd app && npm run check && npm test && npm run build
cd .. && node tools/inventory/tests.mjs --check
node tools/inventory/coverage.mjs           # every SQL_ENGINE §6 row answered for every engine
node tools/inventory/dependencies.mjs       # only published releases of dependencies
node tools/inventory/status.mjs             # generated state of README and SQL_ENGINE up to date
node tools/architecture/graph.mjs --check   # dependencies allowed and architecture graph up to date
node tools/orient/features.mjs --check      # catalogue, rules and playbooks valid; map, router, skills and docs/map/* up to date
node tools/orient/stack.mjs --check         # docs/map/STACK.md matches the lockfiles
node tools/orient/eval.mjs --check          # orient has not got worse than tests/orient/orient.json (tolerance inside)
```

Blocks between `<!-- generated: … -->` markers are written by those tools; never edit them by hand. `status.mjs --write` and `graph.mjs --write` regenerate them. `graphify-out/` is the optional exploratory symbol graph. It is not versioned: build it with `graphify update .` if you have [graphify](https://github.com/Graphify-Labs/graphify) (`graphifyy` on PyPI) installed, or download the `graphify-out` artifact of the `Graph` workflow, which rebuilds it from `develop`. Agents start from [AGENTS.md](AGENTS.md); to change what they are told (features, rules, playbooks), edit `tools/architecture/model.json` and run `node tools/orient/features.mjs --write` ([docs/AI.md](docs/AI.md#changing-the-toolkit)); after changing dependencies, `node tools/orient/stack.mjs --write`.

CI runs the same gate with Rust 1.90 (`.github/workflows/rust.yml`, on the packages a change touches and those that depend on them; see `tools/ci/README.md`); a newer local clippy can miss a lint that 1.90 reports, so `cargo +1.90 clippy --workspace --all-targets -- -D warnings` reproduces it exactly. Every test file needs an entry in `tests/inventory.json` with its owner, the property it protects, its risk, its gate and a decision; the `--check` fails until it has one.

The **E2E** workflow builds the app and drives it on Linux/WebKitGTK against disposable MySQL and PostgreSQL servers. `app/tests/e2e/run.mjs` uses the keyboard through `tauri-driver`: connecting, running with Ctrl+Enter, confirming and cancelling a destructive statement, the production confirmation in the console and the grid, counting the total, and the console text after a restart. It needs `WebKitWebDriver`, so it usually runs only in CI. `app/tests/e2e/resources.mjs` opens the app with the WebKit inspector and checks that reconnecting, opening and closing consoles and idling leave no memory, editors or work behind; it also runs locally with `xvfb-run` ([tools/bench/README.md](tools/bench/README.md#resource-cycles)). Windows/WebView2 and macOS/WKWebView remain a manual smoke test before a release.

New code goes in its domain folder ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#rules-for-the-app)): `workspace/`, `editor/`, `results/` or `connections/` in the frontend; `commands/` adapts and `services/` does the work in the backend. Its test lives next to it. A new backend command is registered in `lib.rs` and added, with its single owner module, to `app/src/lib/backend.test.ts`.

## Tests against a real database

`cargo test --workspace` needs no database. Tests that do are marked `#[ignore]` and run against the servers of `tools/test-dbs` (MySQL, MariaDB and PostgreSQL with the Sakila / Pagila sample databases), one container per exact release, pinned by digest in `tools/test-dbs/lines.json`:

```bash
tools/test-dbs/up.sh                       # or one verified release: tools/test-dbs/up.sh postgres=14.24
cargo test -p rowly-server-tests -- --ignored --test-threads=1
```

`safety` tests the guard, `analysis` the statement splitter and the analyzer, `generated` the SQL the app writes; `contract` tests the drivers through the API the app uses: results, truncation, errors, session, introspection and TLS (what each image offers is the `tls` of its release in `lines.json`). Before running, the harness checks that the server is the release `lines.json` declares. What a release lacks counts as N/A only if the server rejects it. See `tools/test-dbs/README.md`.

`tools/test-dbs/lines.sh` checks version-line boundaries. CI runs all of this on every engine PR, for every verified exact release of the affected engines (`.github/workflows/sql-engine.yml`); the commands and rules are in [SQL_ENGINE.md, §7](SQL_ENGINE.md#7-gates). Do not advertise a release as verified without its complete evidence.

Version support packs (SQL_ENGINE.md, §11) come from `support/` with `node tools/support/publish.mjs --out <dir> --evidence <sql-engine.yml real-* and lines-* artifacts from the same commit>`, with the update signing key in `TAURI_SIGNING_PRIVATE_KEY`; the tool refuses without complete evidence. Test fixtures are regenerated with `node tests/support/fixtures.mjs` and signed with `tests/support/test-key`, a test-only key.

When preparing a release, check support dates against each vendor's official notices, then run `python3 tools/support/vendor-support.py` from the repository root. The script uses `endoflife.date` as a release list and applies official exceptions where dates disagree. Review the diff of `tools/support/vendor-support.json` and run `node tools/inventory/status.mjs --write`, which regenerates SQL_ENGINE §5.3 from it.

The support window moves with the calendar: 90 days before a verified release leaves it, `tools/test-dbs/window.mjs` warns in CI (without failing), and the app release is not published while it stays in `verified` after the date. Then move it from `verified` to `retired` in `tools/test-dbs/lines.json`, with `until` and `evidence` (commit and run of its last green `sql-engine.yml` evidence); its line stays and keeps connecting, as SQL_ENGINE §5.2 says. Regenerate the state with `node tools/inventory/status.mjs --write`.

## Adding a database engine

Follow [ENGINE_GUIDE.md](ENGINE_GUIDE.md). It starts with the template, which registers the engine, and from there the compiler and the tests name every step left:

```bash
node tools/engine/new.mjs <id> --like <mysql|mariadb|postgres>
```

An integration without the full matrix remains experimental, not verified support (SQL_ENGINE §4).

## Releasing

For maintainers.

1. Bump the version in `Cargo.toml`, `app/package.json` and `app/src-tauri/tauri.conf.json`, along with their lockfiles.
2. Open a pull request from `develop` into `main` and merge it once `CI gate` passes.
3. Tag the merge commit:

   ```bash
   git switch main
   git pull --ff-only
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

The tag starts `release.yml`, which builds and signs the installers for every system, the `latest.json` that the app reads for updates, and a PKGBUILD ready for the AUR. The tag must match the version in `tauri.conf.json`. A tag like `v0.3.0-rc.1` publishes a pre-release.

Never delete a release. The app lets people go back to any published version.

Updates are signed with the key stored in the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. If that key is lost, installed copies will reject every future update, so keep a backup.

### Release highlight

Before tagging, decide whether the release has a highlight worth telling. If it does, attach `highlight.json` (and its image, if any) to the GitHub release; the update prompt of the installed app shows it. Without it, the prompt is the classic "vX.Y.Z available".

- Format: [`docs/release/highlight.example.json`](docs/release/highlight.example.json). `format` is `1`; `title` is required; `badge`, up to four `items`, `image` and `imageAlt` are optional. Every text is a map by language (`es`, `en`, `pt-BR`, `fr`, `de`) and must include `en`, which is the fallback.
- Icons for `items`: `sparkles`, `database`, `table`, `pencil`, `eye`, `shield-check`, `zap`, `keyboard`, `search`, `history`, `file-code`, `palette`, `undo`, `check`, `rocket`, `wand`. An unknown one shows `sparkles`.
- Art: every highlight carries its own `image`, a plain file name next to `highlight.json`, PNG, WebP or JPEG, up to 1.5 MB. Draw it wide, 1600 x 640 px, with the subject in the centre: Settings crops the sides and fades the top edge into the panel, and the update prompt shows it whole. Without an image the app draws a landscape of its own for that version (`app/src/lib/releaseArt.ts`).
- The release workflow publishes `docs/release/<tag>.json` as `highlight.json`, together with the image it names, from `docs/release/`.
- The app checks the file and falls back to the classic prompt on any error (`app/src-tauri/src/release_highlight.rs`); the example is validated by its tests.

## Website

The website lives in `site/`: plain HTML, CSS and JavaScript, English at `site/index.html` and Spanish at `site/es/index.html`. Keep both in sync. The community pages (`/community/` and `/es/comunidad/`) are generated from `site/_community/`: the layout, hub and area templates, and `community.json` with the texts of each language and the Giscus configuration. Pages are templates: `.github/scripts/render-site.py` fills `{{version}}` and `{{site}}` with the latest published release and the site address (the `SITE_URL` repository variable, GitHub Pages by default), and `{{engines}}` with the verified releases of the engines block in this README. GitHub Pages republishes the site on every push to `main` that touches `site/` and after each Release run. To try it locally, run `SITE_URL=https://localhost/ python3 .github/scripts/render-site.py _site && python3 -m http.server --directory _site`. Screenshots live in `site/assets/img/shots/`, in light and dark and in English and Spanish, taken from the real app with sample data by [`tools/site-shots`](tools/site-shots/README.md).

## Style

- Short commit messages in the imperative, in English or Spanish.
- Only published releases of dependencies: no forks, no unpublished branches or commits, no patches of our own (`tools/inventory/dependencies.mjs` fails on them). What upstream lacks stays as a documented gap in SQL_ENGINE.md, §9.
- No abstractions ahead of need. If an engine needs something `DbConnector` does not cover, raise it in an issue first.
- Public docs are written in English with a Spanish copy in `*.es.md`. Keep both in sync. Temporary design notes are in Spanish.
