import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    react(),
    // The repository's examples build with the React Compiler enabled. Mantine's components are
    // opaque to it; this page's own components are the part the compiler sees and memoises.
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
