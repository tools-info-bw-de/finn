import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
	plugins: [
		basicSsl(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// adapter-auto only supports some environments, see https://svelte.dev/docs/kit/adapter-auto for a list.
			// If your environment is not supported, or you settled on a specific environment, switch out the adapter.
			// See https://svelte.dev/docs/kit/adapters for more information about adapters.
			adapter: adapter()
		})
	],
	test: {
		// Logik- und Simulationstests (ohne Browser); Oberflächentests: tests/e2e mit Playwright
		include: ['tests/unit/**/*.test.ts', 'tests/simulation/**/*.test.ts'],
		environment: 'node',
		testTimeout: 30000,
		// Die Simulation nutzt globalen Zustand (Knoten, Kabel, Timer) -> Dateien nacheinander
		fileParallelism: false
	},
	server: {
		host: '0.0.0.0',
		allowedHosts: true,
		hmr: {
			protocol: 'wss',
			host: 'localhost',
			port: 5173,
			clientPort: 5173
		}
	}
});
