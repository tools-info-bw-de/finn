<script lang="ts">
	import { nodes, editNode } from '$lib/states/nodes.svelte';
	import { Router } from '$lib/engine/Router.svelte';
	import { RouterInterface } from '$lib/engine/RouterInterface.svelte';
	import { highlightedCable } from '$lib/states/cables.svelte';
	import { onDestroy } from 'svelte';
	import { IPv4Pattern, isValidIPv4, isValidNetmask } from '$lib/engine/helpers';
	import CopyButton from './CopyButton.svelte';
	import type { RouteEntry } from '$lib/engine/Router.svelte';

	let n: Router | undefined = $derived(nodes.find((n) => n.uuid === editNode.uuid)) as
		Router | undefined;

	let selectedTab = $state<string>('general');

	/** Leer oder die IP der eigenen Schnittstelle bedeutet: direkt verbunden (kein Gateway). */
	function setNextHop(route: RouteEntry, value: string) {
		const v = value.trim();
		route.nextHop = v === '' || v === route.iface.networkLayer.config.ipAddress ? null : v;
		n?.routeChanged();
	}

	function setIface(route: RouteEntry, uuid: string) {
		const iface = n?.interfaces.find((i) => i.uuid === uuid);
		if (iface) route.iface = iface;
		n?.routeChanged();
	}

	$effect(() => {
		if (selectedTab.startsWith('interface-')) {
			highlightCable();
		} else {
			highlightedCable.uuid = '';
		}
	});

	onDestroy(() => {
		highlightedCable.uuid = '';
	});

	function highlightCable() {
		if (n) {
			if (!selectedTab.startsWith('interface-')) {
				return;
			}
			const index = parseInt(selectedTab.split('-')[1]);
			const iface = n.interfaces[index];
			const cable = iface.dataLinkLayer.cable;
			if (cable) {
				highlightedCable.uuid = cable.uuid;
			} else {
				highlightedCable.uuid = '';
			}
		}
	}
</script>

<ul class="nav nav-pills mb-3 align-items-center">
	<li class="nav-item">
		<button
			class="nav-link"
			class:active={selectedTab === 'general'}
			onclick={() => {
				selectedTab = 'general';
			}}
			aria-current="page">Allgemein</button
		>
	</li>
	<div class="border rounded-2 mx-2 d-flex flex-row p-1">
		{#each n?.interfaces as iface, index (iface.networkLayer.config.macAddress)}
			<li class="nav-item">
				<button
					class="nav-link"
					class:active={selectedTab === `interface-${index}`}
					onclick={() => {
						selectedTab = `interface-${index}`;
					}}
					aria-current="page">{iface.networkLayer.config.ipAddress}</button
				>
			</li>
		{/each}

		<li class="nav-item ms-1">
			<button
				class=" btn btn-outline-primary addInterfaceButton"
				onclick={() => {
					n?.addInterface();
				}}
				aria-current="page"
				><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 640 640"
					><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.--><path
						d="M160 96C124.7 96 96 124.7 96 160L96 480C96 515.3 124.7 544 160 544L480 544C515.3 544 544 515.3 544 480L544 160C544 124.7 515.3 96 480 96L160 96zM296 408L296 344L232 344C218.7 344 208 333.3 208 320C208 306.7 218.7 296 232 296L296 296L296 232C296 218.7 306.7 208 320 208C333.3 208 344 218.7 344 232L344 296L408 296C421.3 296 432 306.7 432 320C432 333.3 421.3 344 408 344L344 344L344 408C344 421.3 333.3 432 320 432C306.7 432 296 421.3 296 408z"
					/></svg
				></button
			>
		</li>
	</div>
	<li class="nav-item">
		<button
			class="nav-link"
			class:active={selectedTab === 'routingtable'}
			onclick={() => {
				selectedTab = 'routingtable';
			}}
			aria-current="page">Weiterleitungstabelle</button
		>
	</li>
</ul>

{#if selectedTab === 'general'}
	<div class="d-flex flex-row justify-content-center gap-3 mb-3">
		<label for="name" class="col-form-label">Name</label>
		<div>
			{#if n}
				<input bind:value={n.name} type="text" class="form-control" id="name" />
			{/if}
		</div>
	</div>
{:else if selectedTab.startsWith('interface-')}
	{@const iface = n?.interfaces[parseInt(selectedTab.split('-')[1])] as RouterInterface}
	<div class="d-grid inputGrid">
		<label for="ip" class="col-form-label">IP-Adresse</label>
		<div class="input-group was-validated">
			{#if n}
				<input
					bind:value={iface.networkLayer.config.ipAddress}
					type="text"
					onchange={() => {
						n.updateConnectedRoute(iface);
						iface.dataLinkLayer.clearCaptureBuffer();
					}}
					class="form-control"
					pattern={IPv4Pattern}
					required
					id="ip"
				/>
			{/if}
			<CopyButton value={iface?.networkLayer.config.ipAddress} />
		</div>
		<label for="netmask" class="col-form-label">Netzmaske</label>
		<div class="input-group">
			{#if n}
				<input
					bind:value={iface.networkLayer.config.netmask}
					type="text"
					onchange={() => {
						n.updateConnectedRoute(iface);
						iface.dataLinkLayer.clearCaptureBuffer();
					}}
					class="form-control {iface.networkLayer.config.netmask &&
					!isValidNetmask(iface.networkLayer.config.netmask)
						? 'is-invalid'
						: 'is-valid'}"
					id="netmask"
					required
				/>
			{/if}
			<CopyButton value={iface?.networkLayer.config.netmask} />
		</div>
		<label for="mac" class="col-form-label">MAC-Adresse</label>
		<div class="input-group">
			{#if n}
				<input
					value={iface.networkLayer.config.macAddress}
					disabled
					type="text"
					class="form-control"
					id="mac"
				/>
			{/if}
			<CopyButton value={iface?.networkLayer.config.macAddress} />
		</div>
	</div>
	{#if n?.interfaces && n?.interfaces.length > 2}
		<button
			class="btn btn-danger mt-3"
			onclick={() => {
				n?.removeInterface(iface);
				selectedTab = 'general';
			}}>Schnittstelle entfernen</button
		>
	{/if}
{:else if selectedTab === 'routingtable'}
	<div class="tableWrapper">
		<table class="table table-sm align-middle routingTable">
			<thead>
				<tr>
					<th scope="col">Ziel</th>
					<th scope="col">Netzmaske</th>
					<th scope="col">Nächstes Gateway</th>
					<th scope="col">Über Schnittstelle</th>
					<th scope="col"></th>
				</tr>
			</thead>
			<tbody>
				<!-- Host-Routen für die eigenen Interface-Adressen (nur Anzeige): Pakete an eine eigene IP
			     nimmt der Router selbst an (Loopback), sie werden nicht weitergeleitet. -->
				{#each n?.interfaces as iface (iface.uuid)}
					<tr class="text-body-secondary">
						<td>{iface.networkLayer.config.ipAddress}</td>
						<td>255.255.255.255</td>
						<td>127.0.0.1</td>
						<td>127.0.0.1</td>
						<td></td>
					</tr>
				{/each}
				{#if n}
					{@const router = n}
					{#each router.routingTable as route (route)}
						{@const ifaceIp = route.iface.networkLayer.config.ipAddress}
						<tr>
							<td>
								<input
									bind:value={route.subnet}
									onchange={() => router.routeChanged()}
									type="text"
									class="form-control form-control-sm {isValidIPv4(route.subnet)
										? ''
										: 'is-invalid'}"
									aria-label="Ziel"
								/>
							</td>
							<td>
								<input
									bind:value={route.netmask}
									onchange={() => router.routeChanged()}
									type="text"
									class="form-control form-control-sm {isValidNetmask(route.netmask)
										? ''
										: 'is-invalid'}"
									aria-label="Netzmaske"
								/>
							</td>
							<td>
								<!-- leer oder eigene Schnittstellen-IP = direkt verbunden (nextHop null) -->
								<input
									value={route.nextHop ?? ifaceIp}
									onchange={(e) => setNextHop(route, e.currentTarget.value)}
									type="text"
									class="form-control form-control-sm {route.nextHop === null ||
									isValidIPv4(route.nextHop)
										? ''
										: 'is-invalid'}"
									aria-label="Nächstes Gateway"
								/>
							</td>
							<td>
								<select
									value={route.iface.uuid}
									onchange={(e) => setIface(route, e.currentTarget.value)}
									class="form-select form-select-sm"
									aria-label="Über Schnittstelle"
								>
									{#each router.interfaces as iface (iface.uuid)}
										<option value={iface.uuid}>{iface.networkLayer.config.ipAddress}</option>
									{/each}
								</select>
							</td>
							<td>
								<button
									class="btn btn-sm btn-outline-danger"
									title="Route löschen"
									aria-label="Route löschen"
									onclick={() => router.removeRoute(route)}>✕</button
								>
							</td>
						</tr>
					{/each}
				{/if}
			</tbody>
		</table>
	</div>
	<div class="d-flex gap-2">
		<button class="btn btn-sm btn-primary" onclick={() => n?.addManualRoute()}
			>Route hinzufügen</button
		>
		<button
			class="btn btn-sm btn-outline-secondary"
			disabled={!n?.routingTableCustomized}
			onclick={() => n?.resetRoutingTable()}>Auf Standard zurücksetzen</button
		>
	</div>
{/if}

<style>
	.addInterfaceButton {
		padding: 0;
		height: 100%;
		width: 2.5rem;
	}

	.addInterfaceButton svg {
		path {
			fill: currentColor;
		}
	}

	.tableWrapper {
		max-height: 230px;
		overflow-y: auto;
	}

	.routingTable th {
		position: sticky;
		top: 0;
		box-shadow: 0 2px 2px -1px rgba(0, 0, 0, 0.4);
	}

	.routingTable input {
		min-width: 8.5rem;
	}

	.inputGrid {
		grid-template-columns: max-content 1fr;
		grid-gap: 0.5rem;
	}
</style>
