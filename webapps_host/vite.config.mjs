import { defineConfig } from 'vite';
export default defineConfig({ root: 'client', base: './', build: { outDir: '../build/energy', emptyOutDir: true, target: 'es2022' } });