<script lang="ts">
	/** Fenster der Zertifizierungsstelle: Schlüsselpaar und ausgestellte Zertifikate mit Rechenweg. */
	import type { Host } from '$lib/engine/Host.svelte';
	import { CA_NAME, certificateData, formatPublicKey, hashModN } from '$lib/engine/tls';
	import { certificateAuthority } from '$lib/states/certificateAuthority.svelte';
	import { nodes } from '$lib/states/nodes.svelte';

	let showPrivate = $state(false);

	let issued = $derived(
		nodes
			.filter((n) => n.type === 'desktop' || n.type === 'notebook')
			.map((n) => n as Host)
			.filter((host) => host.webServer.httpsEnabled && host.webServer.certificate)
			.map((host) => ({ host, certificate: host.webServer.certificate! }))
	);
</script>

<div class="ca background p-2 flex-fill">
	{#if certificateAuthority.key}
		{@const key = certificateAuthority.key}
		<p class="small mb-2">
			Die <strong>{CA_NAME}</strong> ist auf allen Geräten als vertrauenswürdig hinterlegt. Mit ihrem
			privaten Schlüssel unterschreibt sie die Zertifikate der Webserver; die Browser prüfen diese Unterschrift
			mit dem öffentlichen Schlüssel.
		</p>

		<div class="d-flex flex-row align-items-center gap-2">
			<strong class="small">Schlüsselpaar (RSA)</strong>
			<button
				type="button"
				class="btn btn-link btn-sm p-0"
				onclick={() => (showPrivate = !showPrivate)}
				>{showPrivate ? 'privaten Teil verbergen' : 'privaten Teil anzeigen'}</button
			>
		</div>
		<table class="table table-sm small keyTable mb-2">
			<tbody>
				<tr>
					<td>Primzahlen</td>
					<td>
						{#if showPrivate}<code>p = {key.p}, q = {key.q}</code>{:else}<code
								>p = •••, q = •••</code
							>{/if}
					</td>
					<td class="private">privat</td>
				</tr>
				<tr>
					<td>Modul</td>
					<td><code>n = p · q = {key.n}</code></td>
					<td class="public">öffentlich</td>
				</tr>
				<tr>
					<td>φ(n)</td>
					<td>
						{#if showPrivate}<code>φ(n) = (p − 1) · (q − 1) = {key.phi}</code>{:else}<code
								>φ(n) = •••</code
							>{/if}
					</td>
					<td class="private">privat</td>
				</tr>
				<tr>
					<td>Öffentlicher Exponent</td>
					<td><code>e = {key.e}</code></td>
					<td class="public">öffentlich</td>
				</tr>
				<tr>
					<td>Privater Exponent</td>
					<td>
						{#if showPrivate}<code>d = e⁻¹ mod φ(n) = {key.d}</code>{:else}<code>d = •••</code>{/if}
					</td>
					<td class="private">privat</td>
				</tr>
			</tbody>
		</table>

		<strong class="small">Ausgestellte Zertifikate</strong>
		{#each issued as { host, certificate } (host.uuid)}
			{@const hash = hashModN(certificateData(certificate), key.n)}
			<div class="cert small mt-1">
				<div>
					<strong>{certificate.names.join(', ')}</strong>
					<span class="text-muted">– Webserver auf {host.name} ({host.config.ipAddress})</span>
				</div>
				<div>
					Öffentlicher Schlüssel des Servers: <code>{formatPublicKey(certificate.publicKey)}</code>
				</div>
				<details>
					<summary>Unterschrift berechnen</summary>
					<pre class="certData">{certificateData(certificate)}</pre>
					<div>
						<code>SHA-256(Zertifikatsdaten) = {hash.hex.slice(0, 16)}…</code>
						<span class="text-muted">(256 Bit)</span>
					</div>
					<div>
						<code>h = SHA-256(…) mod n = {hash.h}</code>
						<span class="text-muted"
							>(gekürzt, denn RSA kann nur Zahlen kleiner als n signieren)</span
						>
					</div>
					<div>
						<code
							>s = hᵈ mod n = {hash.h}^{showPrivate ? key.d : 'd'} mod {key.n} = {certificate.signature}</code
						>
					</div>
				</details>
			</div>
		{:else}
			<div class="small text-muted">Noch keine Zertifikate ausgestellt.</div>
		{/each}
	{:else}
		<div class="small text-muted">Noch kein Server nutzt HTTPS.</div>
	{/if}
</div>

<style>
	.ca {
		height: 100%;
		overflow-y: auto;
		min-height: 0;
	}

	.keyTable td {
		vertical-align: middle;
	}

	.private {
		color: #e03131;
		text-align: right;
	}

	.public {
		color: #2f9e44;
		text-align: right;
	}

	.cert {
		border: 1px solid #45475a;
		border-radius: 0.4rem;
		padding: 0.3rem 0.5rem;
	}

	:global([data-bs-theme='light'] .cert) {
		border-color: #c6c9cf;
	}

	.certData {
		margin: 0.2rem 0;
		padding: 0.2rem 0.4rem;
		font-size: 0.75rem;
		background-color: #89b4fa20;
		border-radius: 0.3rem;
		white-space: pre-wrap;
	}

	summary {
		cursor: pointer;
	}
</style>
