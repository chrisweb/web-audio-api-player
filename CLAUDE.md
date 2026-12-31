# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

UI-agnostic audio player library for the browser (TypeScript, ESM, no runtime dependencies), published to npm as `web-audio-api-player`.

## Commands

- `npm run build`: bundles `src/index.ts` into `dist/index.js`, `dist/index.min.js` (terser, strips `console.*`) and one bundled `dist/index.d.ts` (rollup-plugin-dts), through `tsconfig.build.json` (only `src/`)
- `npm run watch`: rebuild on change
- `npm run lint`: ESLint over the whole repository (library, tests, examples), warnings fail it
- `npm run typecheck`: type check of the sources and all tests, including `test/types/consumer.ts` against the built `dist/index.d.ts` (build first), then of `src/` alone with the build settings (ES2017 built-ins)
- `npm test`: build, `check-build`, type check, unit tests with the coverage gate, browser tests
- `npm run check-build`: `es-check` verifies that `dist/` is ES2017 syntax
- `npm run support`: the browser support decisions against the caniuse data, and the browser APIs the code uses against MDN browser-compat-data (see Browser support), exits 1 when something no longer holds
- `npm run test-unit`: the unit tests only; `npm run test-coverage`: the same with c8, fails below 100% lines, branches and functions of `src/`
- `npm run test-browser`: the browser tests only, against the current `dist/` (run `npm run build` first after a source change)
- `npm run example-install` (once), then `npm run test-example`: builds the library and the simple player example, tests the example's UI
- `npm run demo-build`: copies the demo page (`examples/demo`), the root `dist/` and waveform-visualizer's build into `.demo-build/` (git-ignored); `npm run test-demo`: that, then the demo tests
- `npm run demo-playlist -- <folder>`: re-encodes the demo's songs from their originals (chris.lu's `public/assets/music`), computes their peaks, writes `examples/demo/playlist.js` and `CREDITS.txt` (needs ffmpeg)
- a single test: `node --test --test-name-pattern="seek while paused" "test/browser/*.test.js"` (unit: `node --test --test-name-pattern="..." test/unit/player/playback.test.ts`)
- Playwright browsers: `npx playwright install chromium firefox` (once, and after updating `playwright`)
- Firefox too: `PLAYWRIGHT_BROWSERS=chromium,firefox npm run test-browser` (bash syntax)

### Updating dependencies

Never use `npm audit fix`, `overrides` or lock-file-only changes. Bump exact versions in `package.json` (no `^`) and run `npm install`. If an advisory remains in an indirect package, report which dependency pulls it in.

Never run `npx update-browserslist-db` (it only rewrites the lockfile): newer browser data comes from bumping `caniuse-lite` in `package.json`, then `npm run support` tells whether a support decision changed.

A dependency update always includes the example packages (`examples/simple-player/client` and `server`), they have their own `package.json` and lockfile.

TypeScript stays on 6.0.x for now. TypeScript 7 (the native compiler) no longer exports the JS compiler API, which `typescript-eslint` (peer `<6.1.0`) and `@rollup/plugin-typescript` need. The examples use the same version. The library and its tests are `strict`, the examples' tsconfigs still set `"strict": false`.

### Testing

Everything runs on `node:test`: unit tests in Node, browser tests in real browsers through Playwright.

- `test/unit/`: TypeScript that Node runs directly (type stripping, imports with `.ts` extensions), every module through its functions. The browser comes from `test/unit/helpers/browser.ts`: `installBrowser()` gives a happy-dom `Window` with the `standardized-audio-context-mock` `AudioContext`, passed to `browserEnvironment()`, never registered globally, with options for legacy browsers (`webkitOnly`, `withoutResume`, `withoutWebAudio`, `canPlayType`). The mock's contexts start suspended and its `onended` never fires on its own. Player tests (`test/unit/player/`) use `createTestPlayer()` from `test/unit/helpers/player.ts`: a real player with a fake `PlaybackMode` whose `control` finishes or fails loads and starts, ends sounds, sets positions, and with `lazySeek` reports a seek's position late like buffer mode. Every test file calls `afterEach(cleanupPlayers)`, a player left open by a failed assertion keeps the process running. The coverage gate is 100% of `src/` (`types.ts` files excluded). `test/unit/exports.test.ts` lists the public exports, `test/unit/readme.test.ts` fails when a public name (an export, a member of the public interfaces of `src/types.ts`, an error code) is missing from the README in backticks. `test/types/consumer.ts` and `test/types/migration.ts` (the code of `MIGRATION.md`) get type checked against `dist/index.d.ts`.
- `test/browser/`: the library's behaviour through its public API, every test in the three player modes and against both builds (`dist/index.js` and `dist/index.min.js`). No server: `page.route` serves a blank page and the build on the fake origin `http://player.test` (paths under `/404/` answer 404, `/wav/<seconds>.wav` serves a WAV tone over HTTP with a real `Content-Length`: blob URLs have none), sounds are WAV tones generated in the page (`test/browser/helpers/page-helpers.js`). Tests wait for the playing state (`waitPlaying`) before they measure time. `snap()` returns the reported time (`t`) and the real audio position (`real`, from recorded `AudioBufferSourceNode.start()` offsets in ajax mode), check both. The helpers (and the demo test's source counter) leave out the player's one-sample silent buffer (`resume()`): when a context gets closed before it ran, it never fires `ended`. Any page error or `console.error` fails a test.
- Locked audio: Playwright's `page.evaluate()` runs code as if the user had interacted with the page, which unlocks audio, and headless Chromium allows autoplay anyway. Tests about locked audio use `launch('chromium', { autoplay: false })` (Chromium's desktop autoplay policy) and `runOnPageLoad()`, which runs the test function as the page's own script (`test/browser/autoplay.test.js`).
- Browsers: Chromium by default, set `PLAYWRIGHT_BROWSERS` (comma separated: `chromium`, `firefox`, `webkit`) for others. Chromium runs with `--disable-audio-output` (its own silent output, real time on every machine). Firefox needs an audio output device (GitHub's runners have none, CI adds a PulseAudio null sink). `launch()` checks once per browser that the audio clock runs at real time, a browser without working audio fails all its tests at once with a clear message. WebKit isn't used: Playwright's WebKit for Windows has no Web Audio API, and on Linux with a virtual output its audio clock runs far too slow. The listener counts use the DevTools protocol and only run in Chromium.
- Time limits: page code gets 15s (`evaluateInPage`), a browser launch 30s, so a hang fails one test with a clear message. `--test-timeout=600000` is only a backstop: in `node:test` it also applies to whole test files.
- `test/example/`: starts the built simple player server on a free port and drives its UI like a user, in audio, ajax and fetch mode (by rewriting the served `client/bootstrap.js`). It always stops the server, also when a test fails.
- `test/demo/`: the demo page served by a real `sirv` server on a free port (range requests like GitHub Pages), driven with real clicks: no song before play, the mode switch while playing (one source plays: an init script counts the playing audio elements and buffer sources), seeking before the song loaded, the code shown for every setting, the credits of every song.
- CI (`.github/workflows/ci.yml`): lint, `npm run support`, `npm test`, `git diff --exit-code -- dist` (the committed build must match the source), the example test, the demo test, on Node 22, 24, 26 (Ubuntu: Chromium and Firefox, with a PulseAudio null sink as audio output) and 26 (Windows: Chromium only, the runners have no audio device). Each job stops after 30 minutes.
- A bug fix comes with a test that fails without the fix: a unit test where possible, a browser test for what only a browser shows. When adding a browser test, check that it fails against a build with the bug (for example `git show <old commit>:dist/index.js > dist/index.js`, run, then `git checkout dist/index.js`).

### Running the example

`examples/simple-player` has two separate packages, `client` and `server`, each with its own `package.json` and lockfile. Build the library first, then `npm run example-install` and `npm run example-build` (or `npm i` and `npm run build` in each folder), then `npm run start` in `server` and open http://127.0.0.1:35000/ (the server reads the `PORT` environment variable, the client uses relative URLs).

The client imports the library straight from the root `dist/`, not from npm or `src/`, so library changes only show up there after a root build. The server serves `dist/` and `assets/` from the root and answers range requests on `/music/:song`.

`dist/` is committed, so source changes normally ship with a rebuilt `dist/`. The examples' `build/` folders are ignored.

### The demo page

`examples/demo` is the public demo page (https://chrisweb.github.io/web-audio-api-player/), aligned with the pages of waveform-visualizer and waveform-data-generator (same look, `demo.css` comes from waveform-visualizer's): `index.html`, `demo.css`, `demo.js` (no framework, no bundler, no request to another server; no CSS nesting, `color-mix()` or `light-dark()`: the maintainer's iPhone runs iOS 16), `playlist.js` and `CREDITS.txt` (generated), `music/` (the songs, 112 kbit/s). It imports `./dist/index.js` and `./waveform-visualizer/index.js`, which `npm run demo-build` copies next to it. "Your code" follows the settings and leaves out options with their default value (`DEFAULTS` in `demo.js`). Songs load only when somebody plays them: each sound gets its known duration, so seeking before play loads nothing. Changing a setting that only works at creation (the player mode, ...) creates a new player, a song that played continues in it.

The songs come from chris.lu. A new one: check its license at the artist's own page (Bandcamp, Free Music Archive), not elsewhere, add it to the table in `scripts/demo-playlist.mjs` and run it. NC licenses: no ads, sponsor buttons or paid features on the page. The songs are not in the npm package (`files` is `dist`).

`.github/workflows/demo.yml` publishes `.demo-build` on GitHub Pages on every push to `beta` (upload and publish are two jobs: a publish step right after the upload didn't find it). At the stable release it switches to `main`, together with the deployment branch of the `github-pages` environment in the repository settings.

## Architecture

`createPlayer(options)` (`src/player.ts`) returns a plain `Player` object. The code is small modules with one job each, state lives in closures and plain records, there are no classes besides `PlayerError`. Modules get what they need passed in (the environment, the graph, functions), never from globals, so tests can hand in their own.

- `player.ts`: the public API and the coordination: options and defaults, queue, current sound, volume and mute, visibility, unlocking. `createPlayerWithEnvironment(options, environment, createMode?)` is the same with an injected browser and mode (unit tests).
- `sound.ts`: `SoundRecord`, the player's mutable state of a sound, and `createSoundView()`, the frozen read-only view apps get (its getters read the record live). Only the player and the modes change records.
- `sound-state.ts`: `nextState(state, event)` throws on a transition its table doesn't list: stopped (load → loading, start → playing), loading (loaded, loadFailed, stop → stopped), playing (pause → paused, seek → seeking, stop or end → stopped), paused (start → playing, stop → stopped), seeking (pause → paused, seeked → playing, stop → stopped).
- `queue.ts` (immutable queue: `addToQueue`, `resolveSound`, `withCurrentIndex`), `sources.ts` (`chooseSource`: the first source the browser can play, an `isPreferred` one first), `volume.ts` (0–100 to gain, persistence), `errors.ts` (`PlayerError` and its codes), `constants.ts`, `types.ts` (the public types)
- `environment.ts`: everything the player takes from the browser, and the only place for browser fallbacks (`webkitAudioContext`, `reportError`). `browserEnvironment(globalThis)` builds it. `setAudioSessionType()` sets `navigator.audioSession.type` (Safari 16.4) and returns false without one, `isAppleMobile` (user agent, iPads that say they are a Mac have a touch screen) is where the silent switch exists. `isAudioAllowed()` asks the browser whether audio may start now: `getAutoplayPolicy('audiocontext')` (Firefox), else a user interaction in progress (`navigator.userActivation.isActive`), else `null` (can't tell).
- `audio-graph.ts`: the `AudioContext` and the master gain. `getContext()` and `getMasterGain()` create, never start (decoding and building nodes work on a suspended context). `resume()` starts the context, synchronously up to the `context.resume()` call (Safari allows it only during the user interaction), and right before it starts a one sample silent buffer (iOS sends Web Audio to the speaker only once a sound started during a user interaction). Chrome and Firefox keep `resume()` pending until a user gesture, and starting can take over a second (slow audio outputs, Firefox on the CI runners): when the browser says audio is allowed it waits as long as it takes, disallowed rejects with `play_not_allowed` right away, and only when it can't tell the wait is bounded (`RESUME_TIMEOUT`, 1s, `player.ts`). An injected context is never suspended or closed (`freeze()` only suspends the player's own context): the app may play its own sounds on it.
- `unlock.ts` (unlocking on user interaction), `visibility.ts` (`document.hidden`), `progress.ts` (the `onPlaying` loop on animation frames)
- `silent-mode.ts`: the silent switch of iOS mutes Web Audio (it plays like a game) but not an `<audio>` element (media). With `playInSilentMode` (default true) `play()` sets the audio session to `'playback'` during the user interaction (`'ambient'` with false). Without an audio session (iOS before 16.4) ajax and fetch mode play a silent WAV (a data URL) in a looping `<audio>` element while a sound plays: it starts in `play()` (and plays and pauses in `unlock()`), the player's `transition()` plays it when a sound starts and pauses it when no sound plays or seeks anymore. No browser tells a page where the switch is.
- `modes/`: one `PlaybackMode` per player mode (contract in `modes/types.ts`): `preloads`, `load`, `start` (resolves `false` when a newer action interrupted it), `pause` (returns the position), `seek`, `stop`, `release` (the sound left the queue: forget its nodes and buffers), `getPosition`, `applySettings`, `unlock?`, `dispose`. Modes handle the audio, the player handles the state: a mode never changes `record.state`.

Audio graph: `source node → the sound's gain node (its gain attribute) → master gain (volume) → destination`.

### The player modes

- **`PLAYER_MODE_AUDIO`** (default, `modes/audio-element.ts`): streams through an `<audio>` element wrapped in a `MediaElementAudioSourceNode`. One element and one source node are shared by every sound (`preloads: false`), so the next sound can't be preloaded while another plays: `loadSound()` of another sound stops the current one (with `onStopped`). The element keeps loading after `canplaythrough`, so `onLoading` reports until the whole file is there. This is deliberate: on iOS the element must be created and unlocked during a user interaction, then reused. Don't move to one element per sound without solving that. Switching sounds disconnects the source node from the previous sound's gain node only. A pause, a stop or another load can interrupt a pending `audioElement.play()`: Chrome rejects it with an `AbortError`, Firefox may still resolve it, either way `start()` resolves `false`. `NotAllowedError` becomes `play_not_allowed`, other errors `load_failed`.
- **`PLAYER_MODE_AJAX`** (`modes/buffer.ts`, downloads through `modes/xhr-loader.ts`): downloads and decodes the whole file once, then plays it through `AudioBufferSourceNode`s. They are single use: every start, seek or resume creates a new one. Their `onended` also fires when the mode stops them, and can arrive after the next node started, so only the event of the current node counts as the end. The position is the start offset plus the context time since. A seek starts the new node after an await, so until then the mode still reports the old position: the player uses the seek target while a sound is seeking.
- **`PLAYER_MODE_FETCH`** (`modes/buffer.ts`, downloads through `modes/fetch-loader.ts`): ajax mode with `fetch`. `crossOrigin` becomes the request's `credentials` (`'use-credentials'` → `'include'`, else `'same-origin'`). The progress comes from reading `response.body` (a `getReader()` loop, not `for await`: Safari can't iterate streams) against `Content-Length`, at most 100% (a compressed transfer counts more bytes, `loaded` can then exceed `total`). Without a usable `Content-Length` (or with a `null` body) the file arrives through `arrayBuffer()`. An abort cancels the reader too (some browsers keep a started body going).

The XHR loader and the `arrayBuffer()` path report 100% once at the end when the last report was below it (Firefox fires no XHR progress events for fast loads). The stream path reports what it counted: a body that ends before `Content-Length` stays below 100%.

Both buffer modes decode through the callbacks of `decodeAudioData` (and its promise where there is one): the promise only exists since Safari 14.1, the `webkitAudioContext` browsers need the callbacks.

### Playback flow

`play()` resolves the sound from the queue, calls `graph.resume()` right away (within the user interaction), halts the previous one (no callbacks), loads it if needed (one pending load per sound, aborted through an `AbortController`), awaits the resume, then `mode.start()`. It resolves once audio plays. `play()`, `pause()`, `stop()`, a `resetQueue()` that stops and a `loadSound()` that takes the shared element increment an operation counter: an older `play()` that finishes later returns without changing anything. A load that a newer action aborted resolves `play()`, `loadSound()` and `setPosition()` instead of rejecting. `resetQueue()` swaps in the new queue synchronously (sounds added right after belong to it) and lets the mode release the removed sounds. Failures reject the promise with a `PlayerError`, errors nobody awaits go to `onError`, else to `environment.reportError()`. Exceptions thrown by the app's callbacks also go to `environment.reportError()` (`safely()`), never into the player's flow. The visibility watch pauses or mutes when the page gets hidden and undoes it when it shows again, unless the app played, paused, stopped, muted or unmuted in between (`byApp()`). `getCurrentTime()` asks the mode only while the sound plays, otherwise the record's position is the truth (pause and seeks keep it up to date).

### Conventions

- Constants are plain exports of `constants.ts`, re-exported by `src/index.ts`, and their types are unions of the values. `test/unit/exports.test.ts` lists the public exports, `test/types/consumer.ts` type checks an app that uses all of them against `dist/index.d.ts`: update both with the public API.
- New player options: `PlayerOptions` in `types.ts`, the defaults in `createPlayerWithEnvironment`, the README.
- The README is the API documentation (`test/unit/readme.test.ts` checks that every public name is in it). Update its options, functions, sound attributes and errors sections, and `MIGRATION.md` for changes from 5.x, when the public API changes.
- `null` means "not set". Imports use `.ts` extensions.

## Browser support

The rule (maintainer): a fallback stays as long as the browsers that need it have more than 0.05% global usage share (caniuse data). `.browserslistrc` lists the oldest supported versions, with the shares that decided them in its comments. Four checks keep the code inside it:

- `tsconfig.build.json`: `target` and `lib` ES2017 plus `Promise.prototype.finally`, so `src/` can't use newer JavaScript built-ins (`npm run typecheck` runs it). Its `dom` lib is the newest, it doesn't limit browser APIs.
- `npm run check-build` (`es-check`): `dist/` is ES2017 syntax
- `eslint-plugin-compat` on `src/`: browser globals the listed browsers lack (`BroadcastChannel`, `reportError`, `navigator.userActivation`). It can't see methods and properties of objects (`context.decodeAudioData`, `response.body`, a reader, `signal.reason`), nor what `environment.ts` reaches through the `globals` object it gets passed.
- `npm run support`: checks the browser APIs the code uses (`USED_APIS` in `scripts/support-report.mjs`, MDN browser-compat-data keys) against the oldest version of each listed browser. A browser API the code starts to use gets its key there; an API with a tested fallback (`reportError`, `getAutoplayPolicy`, `userActivation`, `AbortSignal.reason`, `audioSession`, `maxTouchPoints`) doesn't.

The fallbacks today: the prefixed `webkitAudioContext` (`environment.ts`), `decodeAudioData` through its callbacks (`modes/buffer.ts`, same browsers), the `cause` of `PlayerError`, which it sets itself (browsers before Safari 15 and Chrome 93 drop `Error`'s `cause` option), and the silent `<audio>` element where Safari has no audio session (iOS 12.2 to 16.3, 0.3% in the caniuse data of December 2026; `silent-mode.ts`). Required, no fallback: `globalThis`, `AbortController`, `Promise.prototype.finally`, `fetch`, response body streams. `npm run support` (`scripts/support-report.mjs`) recomputes these decisions from `caniuse-lite`; CI runs it, so a `caniuse-lite` bump that flips a decision fails. `globalThis` and the `cause` option aren't in the caniuse data: the script lists them for a check by hand (MDN browser-compat-data).

## Releases

Every release follows these steps:

1. Make sure there is a ticket (a GitHub issue) that explains everything that is in the release. Bump `caniuse-lite`, run `npm run support` and update `.browserslistrc` and its comments.
2. Work on a ticket branch, never directly on `main`. Branch names are descriptive snake_case (`tests_ci_and_bug_fixes`), commit messages start with the ticket number (`#4 add tests`).
3. Merge into `main` only when everything is fully tested, for a stable release. For a beta release, merge into the `beta` branch.
4. The user publishes the releases on npm manually: never run `npm publish`.
5. After a release, publish a release note on GitHub with its releases tool (`gh release create`). The stable release also moves the demo page to `main` (`demo.yml`, the `github-pages` environment) and the install command on the page and in the README from `@beta` to the plain package.
6. When the stable release is done, mark the ticket as resolved, with a reference to the PR (closes PR #XY).

In the PR description, refer to the ticket with `refs #N`, not `closes #N`: GitHub closes a ticket as soon as a PR with `closes #N` gets merged into `main`, which is before the release is done.
