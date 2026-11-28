import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    react(),
    // The React Compiler runs as a Babel preset ahead of the JSX transform. It is the same build
    // the Web example proves the library's eligibility with, applied here to the application that
    // drives the authoring store, so the studio's components are compiler-eligible too.
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
