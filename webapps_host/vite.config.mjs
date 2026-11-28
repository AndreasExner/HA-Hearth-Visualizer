import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
export function visualConfig(id = 'energy', projectRoot = root) { return defineConfig({
	root: path.join(projectRoot, 'visuals', id, 'client'),
	base: './',
	server: { fs: { allow: [projectRoot] } },
	plugins: [{
		name: 'normalize-html-newlines',
		transformIndexHtml: { order: 'pre', handler: html => html.replace(/\r\n/g, '\n') },
	}],
	build: { outDir: path.join(projectRoot, 'build', id), emptyOutDir: true, target: 'es2022' },
}); }
export default visualConfig(process.env.VISUAL_ID ?? 'energy');