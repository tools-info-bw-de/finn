<script lang="ts">
	/**
	 * Hinter dem Schloss-Symbol des Browsers: Verbindungsdetails (Diffie-Hellman), Prüfung des
	 * Zertifikats mit Rechenweg und der Vertrauensspeicher des Geräts.
	 */
	import type { WebBrowserService } from '$lib/engine/services/WebBrowserService.svelte';
	import type { TlsClientSession } from '$lib/engine/services/TlsConnection';
	import { CA_NAME, DH_G, DH_P, formatPublicKey } from '$lib/engine/tls';
	import { certificateAuthority } from '$lib/states/certificateAuthority.svelte';

	let {
		browser,
		session,
		hostId,
		onclose
	}: {
		browser: WebBrowserService;
		session: TlsClientSession | undefined;
		hostId: string;
		onclose: () => void;
	} = $props();

	let checks = $derived(session?.checks);
</script>

{#snippet reducedHash(input: string, hex: string, n: number, h: number)}
	<code>SHA-256({input}) = {hex.slice(0, 16)}…</code> <span class="hint">(256 Bit)</span><br />
	<code>h = SHA-256(…) mod {n} = {h}</code>
	<span class="hint">(gekürzt, denn RSA kann nur Zahlen kleiner als n signieren)</span><br />
{/snippet}

{#snippet check(ok: boolean, title: string)}
	<div class="checkTitle">
		<span class={ok ? 'ok' : 'fail'}>{ok ? '✔' : '✘'}</span>
		{title}
	</div>
{/snippet}

<div class="tlsInfo shadow">
	<div class="d-flex flex-row justify-content-between align-items-center mb-1">
		<strong>Verbindungsinformationen</strong>
		<button type="button" class="btn-close btn-sm" aria-label="Schließen" onclick={onclose}
		></button>
	</div>

	{#if session && checks}
		{#if session.accepted}
			<div class="status fail">Nicht sicher – die Zertifikatswarnung wurde übergangen.</div>
		{:else}
			<div class="status ok">Verbindung zu {session.serverName} ist verschlüsselt (TLS).</div>
		{/if}

		<div class="sectionTitle">Schlüsselaustausch (Diffie-Hellman, p = {DH_P}, g = {DH_G})</div>
		<table class="calc">
			<tbody>
				<tr>
					<td>geheime Zahl a:</td>
					<td><code>a = {session.a}</code> <span class="hint">(kennt nur dieser Browser)</span></td>
				</tr>
				<tr>
					<td>gesendet:</td>
					<td><code>A = gᵃ mod p = {DH_G}^{session.a} mod {DH_P} = {session.A}</code></td>
				</tr>
				<tr>
					<td>vom Server:</td>
					<td><code>B = {session.B}</code></td>
				</tr>
				<tr>
					<td>gemeinsam:</td>
					<td>
						<code>K = Bᵃ mod p = {session.B}^{session.a} mod {DH_P} = {session.K}</code>
						<span class="hint">(wurde nie übertragen)</span>
					</td>
				</tr>
			</tbody>
		</table>
		<table class="calc mt-1">
			<tbody>
				<tr><td>Client-Zufall:</td><td><code>{session.clientRandom}</code></td></tr>
				<tr><td>Server-Zufall:</td><td><code>{session.serverRandom}</code></td></tr>
			</tbody>
		</table>
		<ul class="hint randomList">
			<li>
				Der gemeinsame geheimen AES-Schlüssel wird aus K <em>und</em> den Client- + Server-Zufallszahlen
				abgeleitet.
			</li>
			<li>
				Der Client-Zufall steckt in der Nachricht, die der Server bei CertificateVerify signiert.
				Ein Angreifer kann deshalb keine mitgeschnittene alte Signatur wiederverwenden.
			</li>
		</ul>

		<div class="sectionTitle">Zertifikat des Servers</div>
		<table class="calc">
			<tbody>
				<tr><td>Inhaber</td><td>{session.certificate.names.join(', ')}</td></tr>
				<tr><td>Aussteller</td><td>{session.certificate.issuer}</td></tr>
				<tr>
					<td>Öffentl. Schlüssel</td>
					<td><code>{formatPublicKey(session.certificate.publicKey)}</code></td>
				</tr>
				<tr><td>Signatur der CA</td><td><code>s = {session.certificate.signature}</code></td></tr>
			</tbody>
		</table>

		<div class="sectionTitle">Prüfung</div>
		{@render check(
			checks.caTrusted,
			`Aussteller „${session.certificate.issuer}“ ist vertrauenswürdig`
		)}
		<div class="checkBody">
			{checks.caTrusted
				? 'Die CA steht im Vertrauensspeicher dieses Geräts (siehe unten).'
				: 'Die CA steht nicht (oder nicht mehr) im Vertrauensspeicher dieses Geräts.'}
		</div>

		{#if checks.caSignature}
			{@const sig = checks.caSignature}
			{@render check(sig.valid, 'Signatur der CA ist gültig')}
			<div class="checkBody">
				{@render reducedHash('Zertifikatsdaten', sig.hash.hex, sig.caKey.n, sig.hash.h)}
				<code
					>sᵉ mod n = {session.certificate.signature}^{sig.caKey.e} mod {sig.caKey.n} = {sig.computed}</code
				>
				{sig.valid ? '= h' : '≠ h'}
				<span class="hint">(mit dem öffentlichen Schlüssel der CA)</span>
			</div>
		{:else}
			{@render check(false, 'Signatur der CA ist gültig')}
			<div class="checkBody">Keine Zertifizierungsstelle bekannt – Signatur nicht prüfbar.</div>
		{/if}

		{@render check(checks.nameMatches, `Zertifikat gilt für „${session.serverName}“`)}
		<div class="checkBody">
			Im Zertifikat stehen: {session.certificate.names.join(', ')}
		</div>

		{@const verify = checks.certificateVerify}
		{@render check(verify.valid, 'Server besitzt den privaten Schlüssel (CertificateVerify)')}
		<div class="checkBody">
			Der Server hat mit seinem <em>privaten</em> Schlüssel den Text von ClientHello, ServerHello
			und Certificate dieser Verbindung signiert. Mit dem öffentlichen Schlüssel aus dem Zertifikat
			lässt sich das prüfen. Das schafft nur, wem der private Schlüssel gehört – ein kopiertes
			Zertifikat allein reicht nicht.
			<details>
				<summary>signierter Text</summary>
				{#each verify.transcript as message (message.type)}
					<pre class="transcript">{message.text}</pre>
				{/each}
			</details>
			{@render reducedHash(
				'ClientHello + ServerHello + Certificate',
				verify.hash.hex,
				session.certificate.publicKey.n,
				verify.hash.h
			)}
			<code
				>sᵉ mod n = {verify.signature}^{session.certificate.publicKey.e} mod {session.certificate
					.publicKey.n} = {verify.computed}</code
			>
			{verify.valid ? '= h' : '≠ h'}
			<span class="hint">(mit dem öffentlichen Schlüssel aus dem Zertifikat)</span>
		</div>
	{:else}
		<div class="status neutral">
			Diese Verbindung ist nicht verschlüsselt (HTTP) – alle Daten können unterwegs mitgelesen
			werden.
		</div>
	{/if}

	<div class="sectionTitle">Vertrauenswürdige Zertifizierungsstellen dieses Geräts</div>
	{#if certificateAuthority.key}
		<div class="form-check">
			<input
				class="form-check-input"
				type="checkbox"
				id="{hostId}-trustRootCA"
				bind:checked={browser.trustRootCA}
			/>
			<label class="form-check-label" for="{hostId}-trustRootCA">
				<strong>{CA_NAME}</strong> – öffentlicher Schlüssel
				<code>{formatPublicKey(certificateAuthority.key)}</code>
			</label>
		</div>
		<div class="hint">Änderungen wirken beim nächsten Seitenaufruf.</div>
	{:else}
		<div class="hint">Noch keine Zertifizierungsstelle vorhanden (kein Server nutzt HTTPS).</div>
	{/if}
</div>

<style>
	.tlsInfo {
		position: absolute;
		top: 2.6rem;
		left: 0.5rem;
		right: 0.5rem;
		max-height: calc(100% - 3rem);
		overflow-y: auto;
		z-index: 5;
		padding: 0.5rem 0.75rem;
		border-radius: 0.5rem;
		border: 1px solid #45475a;
		background-color: var(--bs-body-bg);
		font-size: 0.8rem;
		user-select: text;
	}

	:global([data-bs-theme='light'] .tlsInfo) {
		border-color: #c6c9cf;
	}

	.status {
		padding: 0.2rem 0.4rem;
		border-radius: 0.3rem;
		margin-bottom: 0.3rem;
	}

	.status.ok {
		background-color: #57c56930;
	}

	.status.fail {
		background-color: #c5575740;
	}

	.status.neutral {
		background-color: #89b4fa30;
	}

	.sectionTitle {
		font-weight: bold;
		margin-top: 0.6rem;
		margin-bottom: 0.2rem;
	}

	.calc td {
		padding: 0.05rem 0.5rem 0.05rem 0;
		vertical-align: top;
	}

	.calc td:first-child {
		white-space: nowrap;
		color: var(--bs-secondary-color);
	}

	.checkTitle {
		margin-top: 0.3rem;
	}

	.checkBody {
		margin-left: 1.3rem;
	}

	.ok {
		color: #2f9e44;
	}

	.fail {
		color: #e03131;
	}

	.status.ok,
	.status.fail {
		color: inherit;
	}

	.hint {
		color: var(--bs-secondary-color);
	}

	code {
		white-space: nowrap;
	}

	.randomList {
		margin: 0.1rem 0 0;
		padding-left: 1.2rem;
	}

	.transcript {
		margin: 0.1rem 0 0.3rem;
		padding: 0.2rem 0.4rem;
		border-radius: 0.3rem;
		background-color: var(--bs-tertiary-bg);
		font-size: 0.75rem;
		white-space: pre-wrap;
	}
</style>
