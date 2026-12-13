<script lang="ts">
	import { nodes, editNode } from '$lib/states/nodes.svelte';
	import { Host } from '$lib/engine/Host.svelte';
	import { IPv4Pattern, isValidIPv4, isValidNetmask } from '$lib/engine/helpers';
	import CopyButton from './CopyButton.svelte';

	let n: Host | undefined = $derived(nodes.find((n) => n.uuid === editNode.uuid)) as
		Host | undefined;

	function handleNameInput(event: Event) {
		if (n) n.name = (event.currentTarget as HTMLInputElement).value;
	}

	let view = $state('general');

	function validClass(valid: boolean): string {
		return valid ? 'is-valid' : 'is-invalid';
	}

	function isValidMac(mac: string): boolean {
		return /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(mac.trim());
	}

	function otherHosts(host: Host): Host[] {
		return nodes.filter(
			(node) => (node.type === 'notebook' || node.type === 'desktop') && node !== host
		) as Host[];
	}

	/** Beim Einschalten einen passenden Adressbereich im eigenen Netz vorschlagen. */
	function toggleServer(host: Host, enabled: boolean) {
		host.dhcp.server.enabled = enabled;
		if (enabled) host.dhcp.suggestRange();
	}
</script>

<div class="d-flex flex-column mx-4">
	<ul class="nav nav-tabs mb-2">
		<li class="nav-item">
			<!-- svelte-ignore a11y_invalid_attribute -->
			<a
				class="nav-link"
				class:active={view === 'general'}
				aria-current="page"
				href="#"
				onclick={() => (view = 'general')}>Allgemein</a
			>
		</li>
		<li class="nav-item">
			<!-- svelte-ignore a11y_invalid_attribute -->
			<a
				class="nav-link"
				class:active={view === 'dhcp'}
				aria-current="page"
				href="#"
				onclick={() => (view = 'dhcp')}
				>DHCP{#if n?.useDHCP || n?.dhcp.server.enabled}<span
						class="dhcp-dot"
						title={n?.dhcp.server.enabled ? 'DHCP-Server aktiv' : 'Verwendet DHCP'}
					></span>{/if}</a
			>
		</li>
	</ul>
	{#if view === 'general'}
		<div class="d-grid inputGrid">
			<label for="name" class="col-form-label">Name</label>
			<div>
				<input
					value={n?.name}
					oninput={handleNameInput}
					type="text"
					class="form-control form-control-sm"
					id="name"
				/>
			</div>

			<label for="mac" class=" col-form-label">MAC</label>
			<div class="input-group">
				<input
					value={n?.config.macAddress}
					disabled
					type="text"
					class="form-control form-control-sm"
					id="mac"
				/>
				<CopyButton value={n?.config.macAddress} />
			</div>

			<label for="ip" class="col-form-label">IP</label>
			<div class="input-group was-validated">
				{#if n}
					<input
						bind:value={n.config.ipAddress}
						onchange={() => n?.dataLinkLayer.clearCaptureBuffer()}
						type="text"
						class="form-control form-control-sm"
						id="ip"
						pattern={IPv4Pattern}
						required
						disabled={n.useDHCP}
					/>
				{/if}
				<CopyButton value={n?.config.ipAddress} />
			</div>

			<label for="netmask" class=" col-form-label">Netzmaske</label>
			<div class="input-group">
				{#if n}
					<input
						bind:value={n.config.netmask}
						onchange={() => n?.dataLinkLayer.clearCaptureBuffer()}
						type="text"
						class="form-control form-control-sm no-icon {n.useDHCP
							? ''
							: n.config.netmask && !isValidNetmask(n.config.netmask)
								? 'is-invalid'
								: 'is-valid'}"
						id="netmask"
						required
						disabled={n.useDHCP}
					/>
				{/if}
				<CopyButton value={n?.config.netmask} />
			</div>

			<label for="gateway" class=" col-form-label">Gateway</label>
			<div class="input-group was-validated">
				{#if n}
					<input
						bind:value={n.config.gateway}
						type="text"
						class="form-control form-control-sm"
						id="gateway"
						pattern={IPv4Pattern}
						disabled={n.useDHCP}
					/>
				{/if}
				<CopyButton value={n?.config.gateway} />
			</div>

			<label for="dns" class=" col-form-label">Domain Name Server</label>
			<div class="input-group was-validated">
				{#if n}
					<input
						bind:value={n.config.dns}
						type="text"
						class="form-control form-control-sm"
						id="dns"
						pattern={IPv4Pattern}
						disabled={n.useDHCP}
					/>
				{/if}
				<CopyButton value={n?.config.dns} />
			</div>
		</div>
	{:else if view === 'dhcp' && n}
		{@const host = n}
		{@const server = host.dhcp.server}
		{@const serverError = server.enabled ? host.dhcp.validateServer() : undefined}
		<div class="d-flex flex-column dhcp">
			<!-- Client -->
			<div class="form-check">
				<input
					class="form-check-input"
					type="checkbox"
					bind:checked={host.useDHCP}
					disabled={server.enabled}
					id="useDHCP"
				/>
				<label class="form-check-label" for="useDHCP"> Gerät über DHCP konfigurieren </label>
			</div>

			<hr />

			<!-- Server -->
			<div
				class="form-check form-switch runningSwitch d-flex flex-row align-self-start"
				style:border-color={server.enabled ? '#57c569' : '#c55757'}
				style:background-color={server.enabled ? '#57c56940' : '#c5575740'}
			>
				<input
					class="form-check-input"
					type="checkbox"
					role="switch"
					id="{host.uuid}-dhcpServerSwitch"
					checked={server.enabled}
					disabled={host.useDHCP}
					onchange={(e) => toggleServer(host, e.currentTarget.checked)}
				/>
				<label class="form-check-label ms-2 nowrap" for="{host.uuid}-dhcpServerSwitch"
					>Gerät als DHCP-Server nutzen
				</label>
			</div>
			{#if server.enabled}
				<div class="small text-body-secondary">
					Ein DHCP-Server braucht selbst eine feste IP-Adresse.
				</div>
			{/if}

			{#if server.enabled}
				<div class="d-grid inputGrid mt-2">
					<label for="dhcpStart" class="col-form-label">Adressen von</label>
					<div class="input-group input-group-sm">
						<input
							bind:value={server.rangeStart}
							type="text"
							class="form-control form-control-sm {validClass(isValidIPv4(server.rangeStart))}"
							id="dhcpStart"
						/>
						<CopyButton value={server.rangeStart} small />
					</div>

					<label for="dhcpEnd" class="col-form-label">Adressen bis</label>
					<div class="input-group input-group-sm">
						<input
							bind:value={server.rangeEnd}
							type="text"
							class="form-control form-control-sm {validClass(isValidIPv4(server.rangeEnd))}"
							id="dhcpEnd"
						/>
						<CopyButton value={server.rangeEnd} small />
					</div>

					<label for="dhcpGateway" class="col-form-label">Gateway</label>
					<div class="input-group input-group-sm">
						<input
							bind:value={server.gateway}
							type="text"
							class="form-control form-control-sm {validClass(
								!server.gateway || isValidIPv4(server.gateway)
							)}"
							id="dhcpGateway"
						/>
						<CopyButton value={server.gateway} small />
					</div>

					<label for="dhcpDns" class="col-form-label">DNS-Server</label>
					<div class="input-group input-group-sm">
						<input
							bind:value={server.dns}
							type="text"
							class="form-control form-control-sm {validClass(
								!server.dns || isValidIPv4(server.dns)
							)}"
							id="dhcpDns"
						/>
						<CopyButton value={server.dns} small />
					</div>
				</div>
				<div class="small text-body-secondary mt-1">
					Netzmaske: wie beim Server ({host.config.netmask || '–'})
				</div>

				<div class="fw-bold mt-3">Statische Zuweisungen</div>
				{#if server.staticLeases.length > 0}
					<table class="table table-sm align-middle mb-1">
						<thead>
							<tr>
								<th>MAC-Adresse</th>
								<th>IP-Adresse</th>
								<th></th>
							</tr>
						</thead>
						<tbody>
							{#each server.staticLeases as lease (lease.uuid)}
								<tr>
									<td>
										<input
											bind:value={lease.mac}
											list="{host.uuid}-dhcpMacs"
											type="text"
											class="form-control form-control-sm {validClass(isValidMac(lease.mac))}"
											aria-label="MAC-Adresse"
										/>
									</td>
									<td>
										<input
											bind:value={lease.ip}
											type="text"
											class="form-control form-control-sm {validClass(isValidIPv4(lease.ip))}"
											aria-label="IP-Adresse"
										/>
									</td>
									<td>
										<button
											class="btn btn-sm btn-outline-danger"
											title="Zuweisung löschen"
											aria-label="Zuweisung löschen"
											onclick={() =>
												(server.staticLeases = server.staticLeases.filter((l) => l !== lease))}
											>✕</button
										>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
					<!-- Vorschläge: MAC-Adressen der anderen Hosts -->
					<datalist id="{host.uuid}-dhcpMacs">
						{#each otherHosts(host) as other (other.uuid)}
							<option value={other.config.macAddress}>{other.name}</option>
						{/each}
					</datalist>
				{/if}
				<button
					class="btn btn-sm btn-outline-primary align-self-start"
					onclick={() => server.staticLeases.push({ uuid: crypto.randomUUID(), mac: '', ip: '' })}
					>Zuweisung hinzufügen</button
				>

				{#if serverError}
					<div class="small text-danger mt-2">{serverError}</div>
				{/if}
			{/if}
		</div>
	{/if}
</div>

<style>
	:global([data-bs-theme='light']) .nav-link.active {
		background-color: #ececec;
		border-top-color: #9c9c9c;
		border-left-color: #9c9c9c;
		border-right-color: #9c9c9c;
	}

	:global([data-bs-theme='light']) .nav-link:hover {
		border-left-color: #9c9c9c;
		border-right-color: #9c9c9c;
		border-top-color: #9c9c9c;
	}

	.nav-tabs {
		--bs-nav-tabs-border-color: #9c9c9c;
	}

	.no-icon,
	.was-validated > input {
		background-image: none !important;
		padding-right: 0 !important;
	}

	/* Punkt im Tab-Titel: DHCP wird genutzt bzw. der DHCP-Server ist aktiv */
	.dhcp-dot {
		display: inline-block;
		width: 0.45rem;
		height: 0.45rem;
		margin-left: 0.3rem;
		margin-bottom: 0.1rem;
		border-radius: 50%;
		background-color: #57c569;
		vertical-align: middle;
	}

	.runningSwitch {
		padding: 0.2rem 0.5rem 0.2rem 2.5rem;
		border: 1px solid;
		border-radius: 0.5rem;
		transition: all 0.2s ease;
	}

	/* Kopier-Knopf bleibt immer rechts neben dem Feld (kein Umbruch) */
	.input-group {
		flex-wrap: nowrap;
	}

	.dhcp .inputGrid input {
		min-width: 9rem;
	}

	.dhcp table input {
		min-width: 9rem;
	}

	.inputGrid {
		grid-template-columns: max-content 1fr;
		grid-gap: 0.5rem;
	}

	:global(.form-control:valid) {
		background-image: none !important;
	}
</style>
