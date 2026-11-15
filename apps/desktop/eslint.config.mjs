import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['out', 'dist', 'release'] },
  js.configs.recommended,
  tseslint.configs.strict,
  {
    files: [
      'electron.vite.config.ts',
      'eslint.config.mjs',
      'scripts/**',
      'src/main/**',
      'src/preload/**',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'warn',
    },
  },
  { ...jsxA11y.flatConfigs.recommended, files: ['src/renderer/**/*.tsx'] },
  prettier,
)
