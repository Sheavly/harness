import { defineConfig } from 'eslint/config';
import { baseConfig } from '@sheavly/eslint-config';

export default defineConfig([...baseConfig({ tsconfigRootDir: import.meta.dirname })]);
