<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import { settings } from '$lib/states/settings.svelte';
	import { badgeBorderColor, badgeColor, getServiceBadges } from './serviceBadges';

	let { host }: { host: Host } = $props();

	let badges = $derived(getServiceBadges(host));
</script>

<div class="d-flex flex-column gap-1">
	{#each badges as badge (badge.label)}
		<div class="d-flex align-items-center">
			<span
				class="badge"
				style:background-color={badgeColor(badge, settings.mode)}
				style:border-color={badgeBorderColor(badge, settings.mode)}>{badge.label}</span
			>
		</div>
	{/each}
</div>

<style scoped>
	.badge {
		font-size: 0.6rem !important;
	}
</style>
