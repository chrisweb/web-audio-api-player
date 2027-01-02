import { defineConfig } from 'eslint/config';
import eslintPlugin from '@eslint/js';
import { configs as tseslintConfigs } from 'typescript-eslint';
import globals from 'globals';
import compat from 'eslint-plugin-compat';

export default defineConfig([
    {
        name: 'project/ignores',
        ignores: [
            '**/node_modules',
            '**/dist',
            '**/build',
            '**/package.json',
            '**/package-lock.json',
            // generated coverage report
            'coverage/',
            // the demo page, built by npm run demo-build
            '.demo-build/',
            // local, git-ignored folders: plans and the agent workspace
            'plans/',
            '.superpowers/',
            // settings and scripts of Claude Code (the status line), not code of the library
            '.claude/',
        ],
    },
    {
        name: 'project/recommended',
        extends: [
            eslintPlugin.configs.recommended,
            ...tseslintConfigs.recommended,
        ],
        languageOptions: {
            globals: {
                ...globals.browser,
                ...Object.fromEntries(Object.keys(globals.node).map((key) => [key, 'off'])),
            },
        },
    },
    {
        // browser APIs the browsers of .browserslistrc lack: guard them (and name the
        // guard in an eslint-disable comment) or decide by the 0.05% rule (npm run support)
        name: 'project/browser-support',
        files: ['src/**/*.ts'],
        extends: [compat.configs['flat/recommended']],
    },
    {
        // the demo page: plain browser code (the library itself gets its browser APIs passed in)
        name: 'project/demo',
        files: ['examples/demo/**/*.js'],
        languageOptions: {
            globals: globals.browser,
        },
    },
    {
        // tests and configuration files run in Node, not in the browser
        name: 'project/node',
        files: ['test/**/*.js', 'test/**/*.ts', 'scripts/**/*.mjs', 'eslint.config.mjs', 'rollup.config.mjs'],
        languageOptions: {
            globals: globals.node,
        },
    },
    {
        // functions passed to page.evaluate() run in the browser page, where
        // test/browser/helpers/page-helpers.js defined these globals
        name: 'project/browser-tests',
        files: ['test/**/*.test.js'],
        languageOptions: {
            globals: {
                ...globals.browser,
                sleep: 'readonly',
                waitPlaying: 'readonly',
                waitFor: 'readonly',
                recordOutput: 'readonly',
                makeWav: 'readonly',
                wavUrl: 'readonly',
                hide: 'readonly',
                snap: 'readonly',
            },
        },
    },
]);
