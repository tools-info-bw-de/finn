import {
	CA_NAME,
	checkCertificateSignature,
	generateRsaKey,
	isRsaKey,
	signCertificate,
	type Certificate,
	type RsaKey,
	type RsaPublicKey
} from '$lib/engine/tls';

/**
 * Die (einzige) Zertifizierungsstelle "Finn Root CA". Jedes Gerät kennt ihren öffentlichen Schlüssel
 * (Vertrauensspeicher im Browser). Ihr Schlüsselpaar wird beim ersten Bedarf erzeugt und mit dem
 * Projekt gespeichert.
 */
export const certificateAuthority = $state<{ key: RsaKey | null }>({ key: null });

/** Schlüssel der CA; wird beim ersten Aufruf erzeugt (nicht während des Renderns aufrufen). */
function caKey(): RsaKey {
	certificateAuthority.key ??= generateRsaKey();
	return certificateAuthority.key;
}

export function caPublicKey(): RsaPublicKey | null {
	const key = certificateAuthority.key;
	return key ? { e: key.e, n: key.n } : null;
}

/** Stellt ein Zertifikat für die angegebenen Namen und den öffentlichen Schlüssel eines Servers aus. */
export function issueCertificate(names: string[], publicKey: RsaPublicKey): Certificate {
	return signCertificate({ names, issuer: CA_NAME, publicKey }, caKey());
}

/** true, wenn das Zertifikat von der aktuellen CA stammt (Signatur passt). */
export function isIssuedByCA(certificate: Certificate): boolean {
	const key = certificateAuthority.key;
	return key !== null && checkCertificateSignature(certificate, key).valid;
}

export function resetCertificateAuthority(): void {
	certificateAuthority.key = null;
}

export function restoreCertificateAuthority(data: unknown): void {
	certificateAuthority.key = isRsaKey(data) ? data : null;
}

/** Kennung des CA-Fensters in der Fensterliste (statt einer Knoten-UUID). */
export const CA_WINDOW_ID = 'finn-root-ca';
