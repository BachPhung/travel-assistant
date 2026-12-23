import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

const TEXT_IN_COMPONENT = 'Take this text from the dictionaries: const t = useMessages()';
const SPOKEN_ATTRIBUTES = '/^(aria-label|aria-roledescription|placeholder|title|alt)$/';

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // Text shown or read out to visitors comes from the dictionaries (src/i18n), never from a
    // component: otherwise it stays English whatever language is chosen
    files: ['src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'JSXText[value=/[A-Za-z]/]', message: TEXT_IN_COMPONENT },
        {
          selector: `JSXAttribute[name.name=${SPOKEN_ATTRIBUTES}] Literal[value=/[A-Za-z]/]`,
          message: TEXT_IN_COMPONENT,
        },
        {
          selector: `JSXAttribute[name.name=${SPOKEN_ATTRIBUTES}] TemplateLiteral`,
          message: TEXT_IN_COMPONENT,
        },
        ...['', 'ConditionalExpression > ', 'LogicalExpression > '].flatMap((inside) => [
          {
            selector: `JSXElement > JSXExpressionContainer > ${inside}Literal[value=/[A-Za-z]/]`,
            message: TEXT_IN_COMPONENT,
          },
          {
            selector: `JSXElement > JSXExpressionContainer > ${inside}TemplateLiteral`,
            message: TEXT_IN_COMPONENT,
          },
        ]),
      ],
    },
  },
]);
