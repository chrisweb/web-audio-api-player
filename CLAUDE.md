# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

UI-agnostic audio player library for the browser (TypeScript, ESM, no runtime dependencies), published to npm as `web-audio-api-player`.

## Commands

- `npm run build`: bundles `src/index.ts` into `dist/index.js`, `dist/index.min.js` (terser, strips `console.*`) and the `.d.ts` files
- `npm run watch`: rebuild on change
- `npm run lint`: ESLint over the whole repository (library, tests, examples), warnings fail it
- `npm run typecheck`: type check only, without touching `dist/`
- `npm test`: build, type check, browser tests
- `npm run test-browser`: the browser tests only, against the current `dist/` (run `npm run build` first after a source change)
- `npm run example-install` (once), then `npm run test-example`: builds the library and the simple player example, tests the example's UI
- a single test: `node --test --test-name-pattern="seek while paused" "test/browser/*.test.js"`
- Playwright browsers: `npx playwright install chromium firefox` (once, and after updating `playwright`)
- Firefox too: `PLAYWRIGHT_BROWSERS=chromium,firefox npm run test-browser` (bash syntax)

### Updating dependencies

Never use `npm audit fix`, `overrides` or lock-file-only changes. Bump exact versions in `package.json` (no `^`) and run `npm install`. If an advisory remains in an indirect package, report which dependency pulls it in.

A dependency update always includes the example packages (`examples/simple-player/client` and `server`), they have their own `package.json` and lockfile.

TypeScript stays on 6.0.x for now. TypeScript 7 (the native compiler) no longer exports the JS compiler API, which `typescript-eslint` (peer `<6.1.0`) and `@rollup/plugin-typescript` need. The examples use the same version. TypeScript 6 turns `strict` on by default, so every tsconfig sets `"strict": false` explicitly until the code gets refactored for strict mode.

### Testing

`node:test` files drive real browsers with Playwright, there are no unit tests yet (they come with the 6.0 rewrite, see #31).

- `test/browser/`: the library's behaviour through its public API, every test in both player modes and against both builds (`dist/index.js` and `dist/index.min.js`). No server: `page.route` serves a blank page and the build on the fake origin `http://player.test`, sounds are WAV tones generated in the page (`test/browser/helpers/page-helpers.js`). Tests wait for the playing state (`waitPlaying`) before they measure time, because `play()` resolves before playback starts in audio mode. `snap()` returns the reported time (`t`) and the real audio position (`real`, from recorded `AudioBufferSourceNode.start()` offsets in ajax mode), check both. Any page error or `console.error` fails a test.
- Browsers: Chromium by default, set `PLAYWRIGHT_BROWSERS` (comma separated: `chromium`, `firefox`, `webkit`) for others. Chromium runs with `--disable-audio-output` (its own silent output, real time on every machine). Firefox needs an audio output device (GitHub's runners have none, CI adds a PulseAudio null sink). `launch()` checks once per browser that the audio clock runs at real time, a browser without working audio fails all its tests at once with a clear message. WebKit isn't used: Playwright's WebKit for Windows has no Web Audio API, and on Linux with a virtual output its audio clock runs far too slow. The listener counts use the DevTools protocol and only run in Chromium.
- Time limits: page code gets 15s (`evaluateInPage`), a browser launch 30s, so a hang fails one test with a clear message. `--test-timeout=600000` is only a backstop: in `node:test` it also applies to whole test files.
- `test/example/`: starts the built simple player server on a free port and drives its UI like a user, in audio mode and in ajax mode (by rewriting the served `client/bootstrap.js`). It always stops the server, also when a test fails.
- CI (`.github/workflows/ci.yml`): lint, `npm test`, `git diff --exit-code -- dist` (the committed build must match the source), the example test, on Node 22, 24, 26 (Ubuntu: Chromium and Firefox, with a PulseAudio null sink as audio output) and 26 (Windows: Chromium only, the runners have no audio device). Each job stops after 30 minutes.
- A bug fix comes with a test that fails without the fix. When adding a test, check that it fails against a build with the bug (for example `git show <old commit>:dist/index.js > dist/index.js`, run, then `git checkout dist/index.js`).

### Running the example

`examples/simple-player` has two separate packages, `client` and `server`, each with its own `package.json` and lockfile. Build the library first, then `npm run example-install` and `npm run example-build` (or `npm i` and `npm run build` in each folder), then `npm run start` in `server` and open http://127.0.0.1:35000/ (the server reads the `PORT` environment variable, the client uses relative URLs).

The client imports the library straight from the root `dist/`, not from npm or `src/`, so library changes only show up there after a root build. The server serves `dist/` and `assets/` from the root and answers range requests on `/music/:song`.

`dist/` is committed, so source changes normally ship with a rebuilt `dist/`. The examples' `build/` folders are ignored.

## Architecture

- `PlayerCore` (`src/library/core.ts`): the public API. Owns the queue, the current index, the options and all playback state transitions
- `PlayerAudio` (`audio.ts`): owns the `AudioContext`, the single shared `<audio>` element, the master gain node, volume persistence and mobile unlocking
- `PlayerSound` (`sound.ts`): per-sound state and user callbacks, plus current time, duration and loop accessors. `PlayerCore` and `PlayerAudio` mutate its public fields directly
- `PlayerRequest` (`request.ts`): XHR to `ArrayBuffer`, used in ajax mode only

Audio graph: `source node → sound.gainNode (always 1) → player gain node (volume) → destination`.

### The two player modes

`loadPlayerMode` selects between two quite different code paths, and most playback changes have to handle both:

- **`PLAYER_MODE_AUDIO`** (default): streams through an `<audio>` element wrapped in a `MediaElementAudioSourceNode`. One element and one source node are shared by every sound in the queue, so the next sound can't be preloaded while another plays. This is deliberate: on iOS the element must be created and unlocked during a user interaction, then reused. Don't move to one element per sound without solving that.
- **`PLAYER_MODE_AJAX`**: downloads and decodes the whole file, then plays it through an `AudioBufferSourceNode`. These nodes are single use, so every pause, stop or seek discards the node and the next play creates a new one. The node has no current time either, so `getCurrentTime()` derives it from `startTime` and `elapsedPlayTime`, which must be kept up to date on play, pause and seek.

`PLAYER_MODE_FETCH` is declared but not implemented.

### Playback flow

`play()` resolves the sound from the queue (updating the index), stops the previous sound if it is a different one, calls `connectSound()`, then either `loadSound(sound, AFTER_LOADING_PLAY)` or `_play()` if the sound is already loaded. Loading finishes by running the "after loading action" (play or seek). In audio mode that happens in the `canplaythrough` listener, so `play()` can resolve before playback has started. A sound that stopped being the current sound while it was loading doesn't start (two sounds would play at once): it gets disconnected instead. In audio mode `disconnectSound()` only removes the shared `MediaElementAudioSourceNode`'s connection to that sound's gain node, never all its connections. `disconnect()` also removes the visibility listener.

`sound.state` has to be set *before* calling `_stop()`, which only resets and disconnects the sound when the state is `STOPPED`.

`_onEnded()` fires differently per mode: the audio element only triggers `onended` at the real end, while an `AudioBufferSourceNode` also triggers it when the player stops it to pause, stop, seek or switch sounds. That event can arrive after the next node got started, so in ajax mode only an event from the sound's current `sourceNode` counts as the end of the sound. Seeking in ajax mode relies on the other events: `setPositionInSeconds()` sets the state to `SEEKING` and stops the node, and the late `onended` of that node makes `_onEnded()` restart playback at the new position. A sound that reaches its end gets reset to `STOPPED` before the next one plays.

In audio mode a pause, a stop or another load can interrupt a pending `audioElement.play()`. Chrome rejects it with an `AbortError`, Firefox may still resolve it. Either way `_play()` returns without changing the state, because the interrupting call already set it (it compares the state before and after the `play()`).

### Conventions

- Constants exist twice: as module-level exports and as `static readonly` members of `PlayerCore` / `PlayerSound`. Only the static ones are reachable by library users, since `src/index.ts` doesn't re-export the others. `audio.ts` also compares against the raw strings (such as `'player_mode_audio'`), so update all three together.
- New player options need an entry in `ICoreOptions` and in the defaults in the `PlayerCore` constructor. If `PlayerAudio` uses them, also add them to `IAudioOptions` and `_audioOptions()`.
- The README is the API documentation. Update its options, functions and sound attributes sections when the public API changes.
- Internal members are `protected` with a `_` prefix. Interfaces start with `I` (enforced as a lint warning).
- TypeScript `strict` is off, and `null` is used throughout for "not set".

## Releases

Every release follows these steps:

1. Make sure there is a ticket (a GitHub issue) that explains everything that is in the release.
2. Work on a ticket branch, never directly on `main`. Branch names are descriptive snake_case (`tests_ci_and_bug_fixes`), commit messages start with the ticket number (`#4 add tests`).
3. Merge into `main` only when everything is fully tested, for a stable release. For a beta release, merge into the `beta` branch.
4. The user publishes the releases on npm manually: never run `npm publish`.
5. After a release, publish a release note on GitHub with its releases tool (`gh release create`).
6. When the stable release is done, mark the ticket as resolved, with a reference to the PR (closes PR #XY).

In the PR description, refer to the ticket with `refs #N`, not `closes #N`: GitHub closes a ticket as soon as a PR with `closes #N` gets merged into `main`, which is before the release is done.
