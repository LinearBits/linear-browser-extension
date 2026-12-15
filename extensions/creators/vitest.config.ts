import { defineConfig } from 'vitest/config';
import { recordingToolsViteAliases } from '../../scripts/recording-tools-path.mjs';

export default defineConfig({
  resolve: {
    alias: recordingToolsViteAliases(),
    dedupe: ['react', 'react-dom', 'lucide-react'],
  },
  test: {
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    clearMocks: true,
    restoreMocks: true,
  },
});
