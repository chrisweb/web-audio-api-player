import { defineConfig } from 'eslint/config';
import eslintPlugin from '@eslint/js';
import { configs as tseslintConfigs } from 'typescript-eslint';
import globals from 'globals';

export default defineConfig([
    {
        name: 'project/ignores',
        ignores: [
            '**/node_modules',
            '**/dist',
            '**/build',
            '**/scripts',
            '**/package.json',
            '**/package-lock.json',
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
        rules: {
            '@typescript-eslint/naming-convention': ['warn', {
                selector: 'interface',
                format: ['PascalCase'],
                custom: {
                    regex: '^I[A-Z]',
                    match: true,
                },
            }],
        },
    },
]);
