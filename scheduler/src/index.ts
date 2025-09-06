export default {
	async scheduled(_event, _env, _ctx): Promise<void> {
		const triggerEndpoint = _env.SERVER_TRIGGER_ENDPOINT; 
		const ts = new Date().toISOString(); 
		const nonce = crypto.randomUUID(); 
		const url = new URL(triggerEndpoint);
		const method = 'GET';
		const bodyHash = ''; // empty for GET

		const canonical = [
			method,
			url.pathname + url.search,
			ts,
			nonce,
			bodyHash,
		].join('\n');

		const sig = await hmacHex(_env.CRON_SHARED_SECRET, canonical);

		await fetch(triggerEndpoint, {
			method,
			headers: {
				'x-cfw-ts': ts,
				'x-cfw-nonce': nonce,
				'x-cfw-sign': sig,
			},
		});
	},
} satisfies ExportedHandler<Env>;

async function hmacHex(secret: string, data: string): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
	return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
