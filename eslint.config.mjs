/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* eslint.config.mjs
* 
* ESLint flat configuration with TypeScript and React hooks rules and the ignored build folders.
* 
*/
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
    { ignores: ['build/**', 'release/**', 'node_modules/**', 'app/**', 'build-output/**', 'cache/**', 'ModCache/**', 'ModHubCache/**'] },
    ...tseslint.configs.recommended,
    {
        files: ['src/renderer/**/*.{ts,tsx}'],
        plugins: { 'react-hooks': reactHooks },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'error',
            // Browser globals that read like local names. A missing variable called `close` silently
            // resolves to window.close() and shuts the app; reference them through `window.` instead.
            'no-restricted-globals': [
                'error',
                ...['close', 'open', 'name', 'status', 'event', 'closed', 'length', 'parent', 'top', 'self', 'origin', 'print', 'stop', 'find', 'blur', 'focus', 'opener', 'frames', 'external', 'history', 'screen'].map((name) => ({
                    name,
                    message: `Use window.${name} if the browser global is really meant.`,
                })),
            ],
        },
    },
    {
        // Type-aware rules: a promise nobody awaits or catches fails silently (or crashes main as an
        // unhandled rejection), and an async function where a void callback is expected does too.
        files: ['src/**/*.{ts,tsx}'],
        languageOptions: {
            parserOptions: { project: ['./tsconfig.node.json', './tsconfig.web.json'], tsconfigRootDir: import.meta.dirname },
        },
        rules: {
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/no-misused-promises': 'error',
        },
    },
    {
        rules: {
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/consistent-type-imports': 'error',
        },
    },
);
