<script lang="ts">
	import letterF from '$lib/assets/letter-f.png';
	import cable from '$lib/assets/cable.png';
	import laptop from '$lib/assets/laptop.png';
	import desktop from '$lib/assets/desktop.png';
	import switchWifi from '$lib/assets/switch-wifi.png';
	import router from '$lib/assets/router.png';
	import terminal from '$lib/assets/terminal.png';
	import dns from '$lib/assets/dns.png';
	import echo from '$lib/assets/echo.png';
	import simpleClient from '$lib/assets/simple-client.png';
	import stop from '$lib/assets/stop.png';
	import webserver from '$lib/assets/webserver.png';
	import editor from '$lib/assets/editor.png';
	import emailServer from '$lib/assets/email-server.png';
	import emailClient from '$lib/assets/email-client.png';
	import trash from '$lib/assets/trash.svg';
	import hammer from '$lib/assets/hammer.svg';
	import play from '$lib/assets/play.svg';
	import light from '$lib/assets/light.svg';
	import dark from '$lib/assets/dark.svg';
	import darklight from '$lib/assets/darklight.svg';
	import scissors from '$lib/assets/scissors.svg';
	import link from '$lib/assets/link.svg';
	import unlink from '$lib/assets/unlink.svg';
	import envelope from '$lib/assets/envelope.svg';
	import warning from '$lib/assets/triangle-exclamation.svg';
	import stopSvg from '$lib/assets/stop.svg';

	// Verwendete Software (package.json), zusammengefasst nach Projekt
	const software: { name: string; url: string; usage: string }[] = [
		{
			name: 'Svelte & SvelteKit',
			url: 'https://svelte.dev',
			usage:
				'Grundgerüst der Anwendung: Oberfläche, Reaktivität und Ausgabe als reine Webseite ohne Server.'
		},
		{
			name: 'TypeScript',
			url: 'https://www.typescriptlang.org',
			usage: 'Programmiersprache der gesamten Simulation (JavaScript mit Typprüfung).'
		},
		{
			name: 'Vite',
			url: 'https://vite.dev',
			usage: 'Entwicklungsserver und Erstellen der fertigen Webseite.'
		},
		{
			name: 'Bootstrap',
			url: 'https://getbootstrap.com',
			usage:
				'Gestaltung von Buttons, Formularen, Dialogen und Menüs; Popper positioniert die Menüs, Sass passt die Farben an.'
		},
		{
			name: 'CodeMirror',
			url: 'https://codemirror.net',
			usage: 'Code-Editor in der Editor-App mit Hervorhebung für HTML, CSS und JavaScript.'
		},
		{
			name: 'xterm.js',
			url: 'https://xtermjs.org',
			usage: 'Kommandozeile der Terminal-App inkl. Anpassung an die Fenstergröße.'
		},
		{
			name: 'ESLint, Prettier & svelte-check',
			url: 'https://eslint.org',
			usage: 'Prüfen und einheitliches Formatieren des Quellcodes während der Entwicklung.'
		},
		{
			name: 'Vitest, Testing Library & jsdom',
			url: 'https://vitest.dev',
			usage: 'Automatisierte Tests der Simulation während der Entwicklung.'
		}
	];

	// Icons von Flaticon (siehe README)
	const flaticon: { label: string; image: string; author: string; url: string }[] = [
		{
			label: 'Logo (F)',
			image: letterF,
			author: 'riajulislam',
			url: 'https://www.flaticon.com/free-icons/letter-f'
		},
		{
			label: 'Kabel',
			image: cable,
			author: 'surang',
			url: 'https://www.flaticon.com/de/kostenlose-icons/kabel'
		},
		{
			label: 'Notebook',
			image: laptop,
			author: 'vectorsmarket15',
			url: 'https://www.flaticon.com/de/kostenlose-icons/computer'
		},
		{
			label: 'Rechner',
			image: desktop,
			author: 'Vector Stall',
			url: 'https://www.flaticon.com/de/kostenlose-icons/pc-turm'
		},
		{
			label: 'Switch',
			image: switchWifi,
			author: 'vectorsmarket15',
			url: 'https://www.flaticon.com/de/kostenlose-icons/modem'
		},
		{
			label: 'Router',
			image: router,
			author: 'Ylivdesign',
			url: 'https://www.flaticon.com/free-icons/isometric'
		},
		{
			label: 'Terminal',
			image: terminal,
			author: 'Bharat Icons',
			url: 'https://www.flaticon.com/free-icons/terminal'
		},
		{ label: 'DNS', image: dns, author: 'Abbasi', url: 'https://www.flaticon.com/free-icons/dns' },
		{
			label: 'Echo-Server',
			image: echo,
			author: 'Pixel perfect',
			url: 'https://www.flaticon.com/free-icons/undo'
		},
		{
			label: 'Simple Client',
			image: simpleClient,
			author: 'Icongeek26',
			url: 'https://www.flaticon.com/free-icons/content'
		},
		{
			label: 'Kabel trennen',
			image: stop,
			author: 'Bartama Graphic',
			url: 'https://www.flaticon.com/free-icons/stop-sign'
		},
		{
			label: 'Webserver',
			image: webserver,
			author: 'iconmas',
			url: 'https://www.flaticon.com/free-icons/ui'
		},
		{
			label: 'Editor',
			image: editor,
			author: 'Magnific',
			url: 'https://www.flaticon.com/free-icons/notepad'
		},
		{
			label: 'E-Mail-Server',
			image: emailServer,
			author: 'Arkinasi',
			url: 'https://www.flaticon.com/free-icons/server'
		},
		{
			label: 'E-Mail-Client',
			image: emailClient,
			author: 'srip',
			url: 'https://www.flaticon.com/free-icons/email'
		}
	];

	// Symbole aus Font Awesome Free (einfarbige SVGs, hier in Textfarbe angezeigt)
	const fontAwesome = [
		trash,
		hammer,
		play,
		stopSvg,
		light,
		dark,
		darklight,
		scissors,
		link,
		unlink,
		envelope,
		warning
	];
</script>

<details class="source-section">
	<summary>Verwendete Software</summary>
	<ul class="list-unstyled mb-0 mt-2">
		{#each software as entry (entry.name)}
			<li class="mb-2">
				<!-- externe Adresse: resolve() gilt nur für Seiten dieser App -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a href={entry.url} target="_blank" rel="noopener noreferrer">{entry.name}</a>:
				<span class="text-body-secondary">{entry.usage}</span>
			</li>
		{/each}
	</ul>
</details>

<details class="source-section">
	<summary>Icons von Flaticon</summary>
	<table class="table table-sm align-middle mb-0 mt-2">
		<tbody>
			{#each flaticon as icon (icon.label)}
				<tr>
					<td class="icon-cell"><img src={icon.image} alt="" /></td>
					<td>{icon.label}</td>
					<td class="text-end">
						<!-- externe Adresse: resolve() gilt nur für Seiten dieser App -->
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<a href={icon.url} target="_blank" rel="noopener noreferrer">{icon.author}</a>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<div class="form-text">
		Alle Icons von <a href="https://www.flaticon.com" target="_blank" rel="noopener noreferrer"
			>Flaticon.com</a
		>, erstellt von den jeweils genannten Autoren.
	</div>
</details>

<details class="source-section">
	<summary>Symbole von Font Awesome</summary>
	<div class="d-flex flex-wrap gap-2 mt-2">
		{#each fontAwesome as symbol (symbol)}
			<span class="fa-symbol" style:--symbol={`url("${symbol}")`}></span>
		{/each}
	</div>
	<div class="form-text">
		Einige Symbole stammen aus
		<a href="https://fontawesome.com" target="_blank" rel="noopener noreferrer">Font Awesome Free</a
		>
		(Lizenz
		<a href="https://fontawesome.com/license/free" target="_blank" rel="noopener noreferrer"
			>CC BY 4.0</a
		>).
	</div>
</details>

<style>
	.source-section {
		border: 1px solid var(--bs-border-color);
		border-radius: 0.5rem;
		padding: 0.4rem 0.75rem;
		margin-bottom: 0.5rem;
		font-size: 0.9rem;
	}

	.source-section summary {
		font-weight: bold;
		cursor: pointer;
	}

	.icon-cell {
		width: 2.5rem;
	}

	.icon-cell img {
		width: 28px;
		height: 28px;
		object-fit: contain;
	}

	/* Einfarbige SVGs als Maske, damit sie in Light und Dark sichtbar sind */
	.fa-symbol {
		width: 1.5rem;
		height: 1.5rem;
		background-color: currentColor;
		mask: var(--symbol) center / contain no-repeat;
		-webkit-mask: var(--symbol) center / contain no-repeat;
	}
</style>
