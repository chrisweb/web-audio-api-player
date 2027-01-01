# Contributing to web-audio-api-player

## contributing (help / PRs appreciated 😊)

please first open a ticket on the [github issues page](https://github.com/chrisweb/web-audio-api-player/issues) of this project and explain what fix or improvement you want to provide (remember the github ticket number, you will need it for the commit message later on). For a bug, the ["Bug Report"](https://github.com/chrisweb/web-audio-api-player/issues/new/choose) template asks for what helps the most: the version, the player mode, the browser and device, and the code. For an idea, check the open issues labelled [enhancement](https://github.com/chrisweb/web-audio-api-player/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement) and [feature request](https://github.com/chrisweb/web-audio-api-player/issues?q=is%3Aissue+is%3Aopen+label%3A%22feature+request%22) first, maybe it is already there: say in that issue that you want to work on it. Questions go to the [discussions page](https://github.com/chrisweb/web-audio-api-player/discussions)

go to the [github page of this project](https://github.com/chrisweb/web-audio-api-player) and hit the fork button, then clone your fork:

```shell
git clone https://github.com/YOUR_GITHUB_USER/web-audio-api-player.git
```

the work on the next version happens in the `beta` branch (right now version 6), start your changes from there:

```shell
git checkout beta
```

when you are done coding, build, run the linting and the tests (see below), then commit your changes (if your commit is related to a ticket, start your commit message with "#TICKET_NUMBER", this will "link" the commit to the ticket)

```shell
git commit -m "#TICKET_NUMBER commit message"
```

now open the github page of your fork and hit the pull request button, the pull request goes into the `beta` branch (`main` only gets the stable releases). In the description, refer to the ticket with `refs #TICKET_NUMBER`. The CI runs the linting, the browser support check and all the tests of your pull request, in Chromium and Firefox

## the goal of this project

a UI-agnostic audio player for the browser: it plays, the app draws. A few things it keeps:

* no runtime dependencies
* it runs in old browsers too: [.browserslistrc](.browserslistrc) lists the oldest supported versions, a fallback stays as long as the browsers that need it have more than 0.05% of the global usage (caniuse data). The source can't use JavaScript built-ins newer than ES2017 (the type check enforces it), and the fallbacks for browsers live in `src/environment.ts`
* the [README](README.md) is the documentation of the API: a test fails when a public name (an export, an option, a function, an error code) is missing from it, and changes of the API from version 5 go into the [migration guide](MIGRATION.md)
* modules get what they need passed in (the browser, the audio graph, functions), never from globals, so that the tests can hand in their own

## development: setup

install a current version of [Node.js](https://nodejs.org), the CI tests Node.js 22, 24 and 26

install the dependencies:

```shell
npm ci
```

the browser tests use [Playwright](https://playwright.dev), install the browsers once (and again after an update of Playwright):

```shell
npx playwright install chromium firefox
```

## development: build

```shell
npm run build
```

it creates `dist/index.js`, `dist/index.min.js` and the types `dist/index.d.ts`. The build (the `dist` folder) is part of the repository: when you change the source code (`src/`), rebuild it and commit it together with your changes, the CI checks that `dist` matches the source. `npm run watch` rebuilds on every change

## development: linting

```shell
npm run lint
```

it checks the source, the tests and the examples, warnings fail it too

## development: tests

```shell
npm test
```

it builds the player, checks that the build is ES2017, checks the types (the type tests use `dist/index.d.ts`), runs the unit tests with the coverage, which has to be 100%, then the browser tests in Chromium

* a bug fix comes with a test that fails without the fix: a unit test where possible, a browser test for what only a browser shows
* the unit tests (`test/unit/`) run in Node.js with a simulated browser (happy-dom and a mock of the Web Audio API): `npm run test-unit`, or `npm run test-coverage` with the coverage report
* the browser tests (`test/browser/`) use the player in real browsers, in its three player modes and with both builds: `npm run test-browser` (build first after a change of the source). In Firefox too (a bash shell): `PLAYWRIGHT_BROWSERS=chromium,firefox npm run test-browser`. Firefox needs a computer with an audio output device, Playwright's WebKit for Windows has no Web Audio API
* a single test, by its name: `node --test --test-name-pattern="seek while paused" "test/browser/*.test.js"` (or a unit test file: `node --test --test-name-pattern="..." test/unit/player/playback.test.ts`)

### browser support

```shell
npm run support
```

it checks the browser APIs the code uses against the oldest supported browsers (MDN browser-compat-data) and the support decisions against the caniuse data. When the code starts to use a new browser API, add it to `USED_APIS` in `scripts/support-report.mjs`

### the demo page

the demo page (`examples/demo`, published on [GitHub Pages](https://chrisweb.github.io/web-audio-api-player/)) has its own tests, they build the page and use it with a local server:

```shell
npm run test-demo
```

the page has to work on iOS 16: no CSS nesting, no `color-mix()` and no `light-dark()`, no framework, no bundler and no request to another server

### the example

the simple player example (`examples/simple-player`) has a client and a server, each with its own dependencies. Its test builds it, starts its server and uses the player UI in all three player modes:

```shell
npm run example-install
npm run test-example
```

to try it yourself: `npm run example-build`, then `npm run start` in `examples/simple-player/server`, and open http://127.0.0.1:35000/

### dependencies

a pull request doesn't update dependencies unless its ticket is about it. Updates bump exact versions in the `package.json` files (the root and both example packages, no `^`) and run `npm install`, without `npm audit fix`, `overrides` or changes to the lockfile alone
