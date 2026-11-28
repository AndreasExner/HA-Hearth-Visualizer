import { defineConfig } from 'vite';
export default defineConfig({
	root: 'client',
	base: './',
	plugins: [{
		name: 'normalize-html-newlines',
		transformIndexHtml: { order: 'pre', handler: html => html.replace(/\r\n/g, '\n') },
	}],
	build: { outDir: '../build/energy', emptyOutDir: true, target: 'es2022' },
});