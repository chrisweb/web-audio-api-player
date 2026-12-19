import pkg from './package.json' with { type: 'json' }
import typescript from '@rollup/plugin-typescript'
import { nodeResolve } from '@rollup/plugin-node-resolve'
import terser from '@rollup/plugin-terser'
import { dts } from 'rollup-plugin-dts'

// until the 6.0 core replaces it, the bundle is built from the 5.x player with its own settings
const TSCONFIG = './tsconfig.legacy.json'

export default [{
    input: 'src/index.ts',
    output: [
        {
            file: pkg.main,
            format: 'esm',
            name: pkg.name,
            sourcemap: true,
        },
        {
            file: 'dist/index.min.js',
            format: 'esm',
            name: pkg.name,
            sourcemap: true,
            plugins: [
                terser({
                    compress: {
                        drop_console: true,
                    },
                    output: {
                        comments: false,
                    },
                    keep_classnames: false,
                    keep_fnames: false,
                }),
            ],
        },
    ],
    plugins: [
        nodeResolve({
            extensions: ['.ts', '.js']
        }),
        typescript({
            tsconfig: TSCONFIG,
            compilerOptions: {
                rootDir: './src',
                // the types get bundled into a single dist/index.d.ts, see below
                declaration: false,
                sourceMap: true
            },
            // resolve include / exclude against the project root, not rootDir
            filterRoot: '.',
            include: ['src/**/*.ts'],
            exclude: ['node_modules', 'dist', 'examples']
        })
    ],
}, {
    // a single declaration file without relative imports, works with old typescript versions too
    input: 'src/index.ts',
    output: {
        file: 'dist/index.d.ts',
        format: 'es',
    },
    plugins: [
        dts({ tsconfig: TSCONFIG }),
    ],
}]
