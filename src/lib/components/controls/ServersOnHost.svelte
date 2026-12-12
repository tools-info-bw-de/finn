<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { settings } from '$lib/states/settings.svelte';

	let { host }: { host: Host } = $props();

	const relevantApps: SvelteMap<string, string> = new SvelteMap<string, string>()
		.set('dns', 'DNS')
		.set('web-server', 'WWW')
		.set('echo-server', 'Echo')
		.set('email-server', 'Mail');

	function isAppRunning(app: { type: string; content: unknown }): boolean {
		if (app.type === 'dns') {
			return host.dnsState().serverRunning;
		} else if (app.type === 'web-server') {
			return host.webServer.serverRunning;
		} else if (app.type === 'echo-server') {
			return host.echoServer.serverRunning;
		} else if (app.type === 'email-server') {
			return host.emailServer.serverRunning;
		}
		return false;
	}
</script>

<div class="d-flex flex-column gap-1">
	{#each host.apps as app (app.type)}
		{#if relevantApps.has(app.type)}
			{@const appRunning = isAppRunning(app)}
			<div class="d-flex align-items-center">
				<span
					class="badge"
					style:background-color={settings.mode === 'edit'
						? '#3c709e90'
						: appRunning
							? '#57c56980'
							: '#c5575780'}
					style:border-color={settings.mode === 'edit' ? '' : appRunning ? '#57c589' : '#c55787'}
					>{app.type === 'web-server' && host.webServer.httpsEnabled
						? 'HTTPS'
						: relevantApps.get(app.type)}</span
				>
			</div>
		{/if}
	{/each}
	<!-- DHCP-Server ist keine App, sondern wird in den Host-Einstellungen eingeschaltet; läuft dann immer -->
	{#if host.dhcp.server.enabled}
		<div class="d-flex align-items-center">
			<span
				class="badge"
				style:background-color={settings.mode === 'edit' ? '#3c709e90' : '#57c56980'}
				style:border-color={settings.mode === 'edit' ? '' : '#57c589'}>DHCP</span
			>
		</div>
	{/if}
</div>

<style scoped>
	.badge {
		font-size: 0.6rem !important;
	}
</style>
