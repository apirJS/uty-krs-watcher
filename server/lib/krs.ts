import * as cheerio from 'cheerio';

type Maybe<T> = T | null;

export interface Subject {
	code: string;
	name?: string;
	take?: boolean;
}

export interface AvailableSubject {
	isFull: boolean;
	code: string;
	name: string;
	sks: string;
	class: string;
	schedule: string;
	/** true if auto-add succeeded (or was already taken when add attempted) */
	isSubjectAdded?: boolean;
}

interface KRSOptions {
	baseURL?: string;
	subjects?: Subject[];
	userAgent?: string;
	timeoutMs?: number;
	debug?: boolean;
	/** If true, try to add the subject when it's targeted + not full + not taken. Default: false */
	autoAdd?: boolean;
}

const LOAD_OPTS = {
	xmlMode: false,
	decodeEntities: true,
	lowerCaseAttributeNames: false,
	lowerCaseTags: false,
};
const SETKEYIN_RE = /setkeyin\('([^']*)'\s*,[^,]+,\s*(\d+)/; // precompiled regex
const trim = (s: string | undefined | null) => (s ? s.trim() : '');
const SELECTORS = {
	takenTable: '#page-wrapper > div.panel.panel-primary > div.panel-body > div.table-responsive > form > table',
	offeringsTable: '#page-wrapper > div.panel.panel-primary > div.panel-body > div > table',
	offeringsLink: '#page-wrapper > div:nth-child(2) > div > a:nth-child(2)',
	loginPuzzle: '#formLogin > div.form-main > form > div.form-group > p',
};

export class KRS {
	private readonly NPM: string;
	private readonly password: string;
	private readonly baseURL: string;
	private readonly subjects: ReadonlyArray<Subject>;
	private readonly timeoutMs: number;
	private readonly userAgent: string;
	private readonly debug: boolean;
	private readonly takenSubjects: Subject[];
	private readonly autoAdd: boolean;
	private cookie: string;
	private lastResponse: Response | null = null;

	// cache wanted codes to avoid recreating Set each time
	private readonly wantedCodes: ReadonlySet<string>;

	constructor(NPM: string, password: string, opts: KRSOptions = {}) {
		this.NPM = NPM;
		this.password = password;
		this.baseURL = opts.baseURL ?? 'https://sia.uty.ac.id';
		this.subjects = opts.subjects ?? [];
		this.timeoutMs = opts.timeoutMs ?? 15_000;
		this.userAgent =
			opts.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
		this.debug = !!opts.debug;
		this.autoAdd = !!opts.autoAdd;
		this.takenSubjects = [];
		this.cookie = '';
		this.wantedCodes = new Set(this.subjects.map((s) => s.code));
	}

	async getTakenSubjects(existingCookie?: string): Promise<Subject[]> {
		try {
			const cookie = existingCookie ?? (await this.login());
			if (!cookie) return [];

			const url = this.baseURL + '/std/krs';
			const html = await this.fetchText(url, {
				method: 'GET',
				headers: this.headers(cookie, this.baseURL + '/'),
			});
			if (!html || html.includes('formLogin')) return [];

			const $ = cheerio.load(html, LOAD_OPTS);
			const rows = $(`${SELECTORS.takenTable} tbody tr`).toArray();
			if (rows.length === 0) return [];

			const taken: Subject[] = new Array(rows.length);
			let j = 0;
			for (const el of rows) {
				const cells = $(el).children('td');
				const code = trim(cells.eq(1).text());
				if (!code) continue;
				const name = trim(cells.eq(2).text());
				taken[j++] = { code, name, take: true };
			}
			const result = j === taken.length ? taken : taken.slice(0, j);

			this.takenSubjects.length = 0;
			Array.prototype.push.apply(this.takenSubjects, result);
			return result;
		} catch {
			return [];
		}
	}

	/**
	 * Offerings page scan.
	 * Logs any row that is: targeted && not full && not taken 
	 * If `autoAdd` is true, will try to add it (silent on error) and set isSubjectAdded.
	 */
	async getSubjectList(): Promise<AvailableSubject[]> {
		try {
			const cookie = await this.login();
			if (!cookie) return [];

			const listURL = await this.getSubjectListPageURL(cookie);
			if (!listURL) return [];

			const taken = await this.getTakenSubjects(cookie);
			const takenCodes = new Set(taken.map((t) => t.code));

			const html = await this.fetchText(listURL, {
				method: 'GET',
				headers: this.headers(cookie, this.baseURL + '/'),
			});
			if (!html) return [];

			const $ = cheerio.load(html, LOAD_OPTS);
			const rows = $(`${SELECTORS.offeringsTable} tbody tr`).toArray();
			if (rows.length === 0) return [];

			const out: AvailableSubject[] = [];
			for (const el of rows) {
				const cells = $(el).children('td');

				// fast path: code first
				const code = trim(cells.eq(1).text());
				if (!this.wantedCodes.has(code)) continue;

				// button in first cell
				const btn = cells.eq(0).find('button');
				const isFull = btn.length !== 1;

				const name = trim(cells.eq(2).text());
				const sks = trim(cells.eq(3).text());
				const cls = trim(cells.eq(6).text());
				const schedule = trim(cells.eq(8).text());

				let isSubjectAdded: boolean | undefined = undefined;

				if (!isFull && !takenCodes.has(code)) {
					if (this.debug) {
						// eslint-disable-next-line no-console
						console.log({ code, name, sks, class: cls, schedule });
					}

					const text = btn.attr('onclick') || '';
					const match = SETKEYIN_RE.exec(text);

					if (match && this.autoAdd) {
						const listKey = match[1];
						const addId = match[2];

						isSubjectAdded = await this.addSubject(listKey, addId, code, cookie);

						if (isSubjectAdded) takenCodes.add(code);
					}
				}

				out.push({
					isFull,
					code,
					name,
					sks,
					class: cls,
					schedule,
					isSubjectAdded,
				});
			}

			return out;
		} catch {
			return [];
		}
	}

	private async login(): Promise<Maybe<string>> {
		try {
			const initResText = await this.fetchText(this.baseURL, {
				method: 'GET',
				headers: this.headers(),
			});
			const initRes = this.lastResponse;
			if (!initResText || !initRes) return null;

			const visitorCookie = this.extractCookies(initRes);
			if (!visitorCookie) return null;

			const $ = cheerio.load(initResText, LOAD_OPTS);
			const challengeSolution = this.solveChallenge($);
			if (!challengeSolution) return null;

			const form = new URLSearchParams();
			form.set('loginNipNim', this.NPM);
			form.set('loginPsw', this.password);
			form.set('mumet', challengeSolution);

			await this.fetchText(this.baseURL, {
				method: 'POST',
				headers: {
					...this.headers(visitorCookie, this.baseURL + '/'),
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: form.toString(),
				redirect: 'manual',
			});

			const res = this.lastResponse;
			const masterCookie = res ? this.extractCookies(res) : null;
			this.cookie = masterCookie ?? visitorCookie;
			return this.cookie;
		} catch {
			return null;
		}
	}

	private async getSubjectListPageURL(cookie: string): Promise<Maybe<string>> {
		try {
			const url = this.baseURL + '/std/krs';
			const html = await this.fetchText(url, {
				method: 'GET',
				headers: this.headers(cookie, this.baseURL + '/'),
			});
			if (!html || html.includes('formLogin')) return null;

			const $ = cheerio.load(html, LOAD_OPTS);
			const relativeHref = $(SELECTORS.offeringsLink).attr('href');
			if (!relativeHref) return null;

			return new URL(relativeHref, this.baseURL).href;
		} catch {
			return null;
		}
	}

	/**
	 * Try to add a subject, verifying by reading taken subjects BEFORE and AFTER.
	 * Silent: returns true/false (no throw).
	 */
	private async addSubject(listKey: string, addId: string, code: string, cookie?: string): Promise<boolean> {
		try {
			const ck = cookie ?? this.cookie;
			if (!ck || !listKey || !addId || !code) return false;

			// pre-check: if already taken, treat as success
			const before = await this.getTakenSubjects(ck);
			if (before.some((s) => s.code === code)) return true;

			const url = `${this.baseURL}/std/krslist/${listKey}/true`;
			const body = new URLSearchParams({ add: addId }).toString();

			await this.fetchText(url, {
				method: 'POST',
				headers: {
					...this.headers(ck, this.baseURL + '/std/krs'),
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body,
			});

			const after = await this.getTakenSubjects(ck);
			const added = after.some((s) => s.code === code);

			if (this.debug) {
				// eslint-disable-next-line no-console
				console.log(`[addSubject] code=${code} -> ${added ? 'ADDED' : 'NOT-ADDED'}`);
			}
			return added;
		} catch {
			return false;
		}
	}

	private async fetchText(url: string, init?: RequestInit, attempts = 2): Promise<Maybe<string>> {
		for (let i = 0; i < attempts; i++) {
			const controller = new AbortController();
			const t = setTimeout(() => controller.abort(), this.timeoutMs);
			try {
				const res = await fetch(url, { ...init, signal: controller.signal });
				this.lastResponse = res;
				const txt = await res.text();
				clearTimeout(t);
				return txt;
			} catch (e) {
				clearTimeout(t);
				if (this.debug) {
					// eslint-disable-next-line no-console
					console.warn(`[fetchText] attempt ${i + 1} failed for ${url}`, e);
				}
				// short sleep yields control without burning CPU
				await this.sleep(250);
			}
		}
		return null;
	}

	private sleep(ms: number) {
		return new Promise((r) => setTimeout(r, ms));
	}

	private extractCookies(res: Response): Maybe<string> {
		try {
			// Cloudflare: Headers may expose getSetCookie()
			const anyHeaders = res.headers as any;
			let setCookies: string[] = [];
			if (typeof anyHeaders.getSetCookie === 'function') {
				setCookies = anyHeaders.getSetCookie() as string[];
			} else {
				const raw = res.headers.get('set-cookie');
				if (raw) {
					setCookies = raw.split(/,(?=[^;]+?=)/g);
				}
			}
			if (!setCookies || setCookies.length === 0) return null;

			// keep only "name=value"
			const pairs: string[] = [];
			for (let i = 0; i < setCookies.length; i++) {
				const p = setCookies[i];
				const v = p ? p.split(';', 1)[0]?.trim() : '';
				if (v) pairs.push(v);
			}
			return pairs.length ? pairs.join('; ') : null;
		} catch {
			return null;
		}
	}

	private solveChallenge($: cheerio.CheerioAPI): Maybe<string> {
		try {
			const text = $(SELECTORS.loginPuzzle).text().trim();
			const nums = text.match(/\d+/g);
			if (!nums || nums.length < 2) return null;
			const a = Number(nums[0]);
			const b = Number(nums[1]);
			if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
			return String(a + b);
		} catch {
			return null;
		}
	}

	private headers(cookie?: string, referer?: string): HeadersInit {
		const h: Record<string, string> = { 'User-Agent': this.userAgent };
		if (cookie) h.Cookie = cookie;
		if (referer) h.Referer = referer;
		return h;
	}
}

