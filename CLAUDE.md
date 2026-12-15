# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

UI-agnostic audio player library for the browser (TypeScript, ESM, no runtime dependencies), published to npm as `web-audio-api-player`.

## Commands

- `npm run build`: bundles `src/index.ts` into `dist/index.js`, `dist/index.min.js` (terser, strips `console.*`) and the `.d.ts` files
- `npm run watch`: rebuild on change
- `npm run lint`: ESLint over `src` and both example packages (the examples have no lint config of their own)
- `npx tsc --noEmit -p .`: type check only, without touching `dist/`

### Updating dependencies

Never use `npm audit fix`, `overrides` or lock-file-only changes. Bump exact versions in `package.json` (no `^`) and run `npm install`. If an advisory remains in an indirect package, report which dependency pulls it in.

A dependency update always includes the example packages (`examples/simple-player/client` and `server`), they have their own `package.json` and lockfile.

TypeScript stays on 6.0.x for now. TypeScript 7 (the native compiler) no longer exports the JS compiler API, which `typescript-eslint` (peer `<6.1.0`) and `@rollup/plugin-typescript` need. The examples use the same version. TypeScript 6 turns `strict` on by default, so every tsconfig sets `"strict": false` explicitly until the code gets refactored for strict mode.

### Testing

There are no tests and no test runner. Verify behaviour by running the simple player example in a browser.

### Running the example

`examples/simple-player` has two separate packages, `client` and `server`, each with its own `package.json` and lockfile. Build the library first, then in each folder run `npm i` and `npm run build`, then `npm run start` in `server` and open http://127.0.0.1:35000/.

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

`play()` resolves the sound from the queue (updating the index), stops the previous sound if it is a different one, calls `connectSound()`, then either `loadSound(sound, AFTER_LOADING_PLAY)` or `_play()` if the sound is already loaded. Loading finishes by running the "after loading action" (play or seek). In audio mode that happens in the `canplaythrough` listener, so `play()` can resolve before playback has started.

`sound.state` has to be set *before* calling `_stop()`, which only resets and disconnects the sound when the state is `STOPPED`.

`_onEnded()` fires differently per mode: the audio element only triggers `onended` at the real end, while an `AudioBufferSourceNode` also triggers it when the player stops it to pause, stop, seek or switch sounds. That event can arrive after the next node got started, so in ajax mode only an event from the sound's current `sourceNode` counts as the end of the sound. Seeking in ajax mode relies on the other events: `setPositionInSeconds()` sets the state to `SEEKING` and stops the node, and the late `onended` of that node makes `_onEnded()` restart playback at the new position. A sound that reaches its end gets reset to `STOPPED` before the next one plays.

In audio mode `audioElement.play()` rejects with an `AbortError` when a pause or another load interrupts it. `_play()` then returns without changing the state, because the interrupting call already set it.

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
