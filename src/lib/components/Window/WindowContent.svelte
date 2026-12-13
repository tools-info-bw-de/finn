<script lang="ts">
	/** Inhalt eines Fensters (Sniffer, Host-Desktop, Switch-Tabelle oder Zertifizierungsstelle). */
	import { nodes } from '$lib/states/nodes.svelte';
	import type { SwitchWifi } from '$lib/engine/SwitchWifi.svelte';
	import type { Host } from '$lib/engine/Host.svelte';
	import type { SnifferView } from '$lib/engine/types';
	import SwitchSAT from './SwitchSAT.svelte';
	import Sniffer from './Sniffer.svelte';
	import HostContent from './HostContent.svelte';
	import CertificateAuthority from './CertificateAuthority.svelte';
	import { CA_WINDOW_ID } from '$lib/states/certificateAuthority.svelte';

	let {
		nodeUuid,
		isSniffer,
		sniffedNode,
		snifferView
	}: {
		nodeUuid: string;
		isSniffer: boolean;
		sniffedNode?: string;
		snifferView: SnifferView;
	} = $props();

	let node = $derived(nodes.find((n) => n.uuid === nodeUuid));
</script>

{#if nodeUuid === CA_WINDOW_ID}
	<CertificateAuthority />
{:else if isSniffer}
	<Sniffer {snifferView} nodeUuid={sniffedNode!} linkLayerUuid={nodeUuid} />
{:else if node?.type === 'notebook' || node?.type === 'desktop'}
	<HostContent host={node as Host} />
{:else if node?.type === 'switch'}
	<SwitchSAT switch_wifi={node as SwitchWifi} />
{/if}
