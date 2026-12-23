import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import Database from 'better-sqlite3';

const root = resolve(import.meta.dirname, '..');

async function freePort() {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as { port: number };
	server.close();
	await once(server, 'close');
	return port;
}

export type Mail = { to: string; text: string };

async function mailbox() {
	const mails: Mail[] = [];
	const server = createServer((socket) => {
		let data = false;
		let to = '';
		let body = '';
		let buffer = '';
		socket.write('220 test\r\n');
		socket.on('error', () => {});
		socket.on('data', (chunk) => {
			buffer += chunk.toString('utf8');
			for (let at = buffer.indexOf('\r\n'); at >= 0; at = buffer.indexOf('\r\n')) {
				const line = buffer.slice(0, at);
				buffer = buffer.slice(at + 2);
				if (data) {
					if (line === '.') {
						data = false;
						mails.push({ to, text: body.replace(/=\n/g, '') });
						body = '';
						socket.write('250 ok\r\n');
					} else body += `${line}\n`;
				} else if (/^DATA/i.test(line)) {
					data = true;
					socket.write('354 go\r\n');
				} else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
				else {
					const recipient = /^RCPT TO:<([^>]+)>/i.exec(line);
					if (recipient) to = recipient[1];
					socket.write('250 ok\r\n');
				}
			}
		});
	}).listen(0, '127.0.0.1');
	await once(server, 'listening');
	return { mails, port: (server.address() as { port: number }).port, close: () => server.close() };
}

export type Json = Record<string, ReturnType<typeof JSON.parse>>;

export class Investor {
	private jar = new Map<string, string>();
	private url: string;
	private origin: string;
	constructor(url: string) {
		this.url = url;
		this.origin = new URL(url).origin;
	}

	async fetch(path: string, init: RequestInit = {}) {
		const response = await fetch(new URL(path, this.origin), {
			redirect: 'manual',
			...init,
			headers: {
				cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '),
				origin: this.origin,
				'x-forwarded-for': '10.0.0.1',
				...init.headers,
			},
		});
		for (const cookie of response.headers.getSetCookie()) {
			const [pair] = cookie.split(';');
			const at = pair.indexOf('=');
			if (pair.slice(at + 1)) this.jar.set(pair.slice(0, at), pair.slice(at + 1));
			else this.jar.delete(pair.slice(0, at));
		}
		return response;
	}

	open() {
		return this.fetch(this.url);
	}

	async step(action: string, fields: Record<string, string>) {
		const response = await this.fetch(`${this.url}?/${action}`, {
			method: 'POST',
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
			body: new URLSearchParams(fields),
		});
		const result = (await response.json()) as Json;
		return { type: result.type as string, status: result.status as number, location: result.location };
	}

	async enter(email: string) {
		await this.open();
		return this.step('email', { email });
	}
}

export class Member extends Investor {
	constructor(origin: string) {
		super(`${origin}/admin`);
	}

	async auth(path: string, body: Json) {
		const response = await this.fetch(`/api/auth/${path}`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-forwarded-for': `10.${[...randomBytes(3)].join('.')}`,
			},
			body: JSON.stringify(body),
		});
		return { status: response.status, body: ((await response.json()) ?? {}) as Json };
	}

	signIn(email: string, password: string) {
		return this.auth('sign-in/email', { email, password });
	}

	async signedIn() {
		return (await this.open()).status === 200;
	}
}

export function authenticatorCode(uri: string, steps = 0) {
	const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
	const secret = new URL(uri).searchParams.get('secret') ?? '';
	const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
	const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
	const digest = createHmac('sha1', key).update(counter).digest();
	const value = digest.readUInt32BE(digest[19] & 15) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}

export async function startApp(options: { env?: Record<string, string>; dataDir?: string } = {}) {
	const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'openroom-test-'));
	const port = await freePort();
	const origin = `http://localhost:${port}`;
	const mail = await mailbox();
	const env: NodeJS.ProcessEnv = {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		NODE_ENV: 'production',
		DATA_DIR: dataDir,
		ORIGIN: origin,
		HOST: '127.0.0.1',
		PORT: String(port),
		ADMIN_EMAIL: 'owner@example.test',
		ADMIN_PASSWORD: 'a-long-test-password',
		OPENROOM_SECRET_KEY: randomBytes(32).toString('hex'),
		EMAIL_FROM: 'Rooms <rooms@example.test>',
		SMTP_HOST: '127.0.0.1',
		SMTP_PORT: String(mail.port),
		...options.env,
	};
	let log = '';
	const child: ChildProcess = spawn(process.execPath, ['src/server/index.ts'], { cwd: root, env });
	child.stdout?.on('data', (d) => (log += d));
	child.stderr?.on('data', (d) => (log += d));
	const ready = async () => {
		for (let i = 0; i < 200; i++) {
			if (child.exitCode !== null) return false;
			if (
				await fetch(`${origin}/healthz`).then(
					(r) => r.ok,
					() => false,
				)
			)
				return true;
			await new Promise((r) => setTimeout(r, 100));
		}
		return false;
	};
	const started = await ready();
	const tool = (...args: string[]) =>
		execFileSync(process.execPath, ['src/launcher/tools.ts', ...args], { cwd: root, env, encoding: 'utf8' });
	const keyFor = (email: string) =>
		(JSON.parse(tool('create-api-key', email, '--name', 'test', '--json')) as { key: string }).key;
	let ownerKey = '';
	const request = async (method: string, path: string, body?: unknown, key?: string) => {
		ownerKey ||= keyFor('owner@example.test');
		const response = await fetch(`${origin}/api/v1${path}`, {
			method,
			headers: {
				authorization: `Bearer ${key ?? ownerKey}`,
				'content-type': 'application/json',
				'x-forwarded-for': '10.0.0.1',
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return { status: response.status, body: (await response.json()) as Json };
	};
	const api = async (method: string, path: string, body?: unknown, key?: string) => {
		const r = await request(method, path, body, key);
		if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
		return r.body;
	};
	const db = <T = Json>(sql: string, ...args: unknown[]) => {
		const handle = new Database(join(dataDir, 'db/openroom.db'));
		try {
			const statement = handle.prepare(sql);
			return (statement.reader ? statement.all(...args) : [statement.run(...args)]) as T[];
		} finally {
			handle.close();
		}
	};
	const upload = async (roomId: string, name: string, bytes: Uint8Array, folderId: string | null = null) => {
		const target = { kind: 'file', roomId, folderId };
		const created = await api('POST', '/uploads', { name, size: bytes.length, target });
		const put = await fetch(created.url, {
			method: 'PUT',
			headers: { 'content-type': 'application/octet-stream' },
			body: Buffer.from(bytes),
		});
		if (!put.ok) throw new Error(`upload: ${put.status}`);
		return (await api('POST', `/uploads/${created.uploadId}/finish`, {})).file as Json;
	};
	const stop = async () => {
		if (child.exitCode === null) {
			child.kill('SIGTERM');
			await once(child, 'exit');
		}
		mail.close();
	};
	return {
		started,
		origin,
		dataDir,
		env,
		api,
		request,
		db,
		upload,
		keyFor,
		tool,
		mails: mail.mails,
		log: () => log,
		room: (name = 'Room') => api('POST', '/rooms', { name }),
		link: (roomId: string, body: Json) => api('POST', `/rooms/${roomId}/links`, { label: 'Link', ...body }),
		stop,
		remove: async () => {
			await stop();
			rmSync(dataDir, { recursive: true, force: true });
		},
	};
}

export type App = Awaited<ReturnType<typeof startApp>>;

export async function pdf(text = 'Hello', pages = 3) {
	const doc = await PDFDocument.create();
	for (let i = 1; i <= pages; i++) doc.addPage([400, 300]).drawText(`${text} ${i}`, { x: 40, y: 150 });
	return Buffer.from(await doc.save());
}

export async function until<T>(read: () => T | undefined | false | Promise<T | undefined | false>) {
	for (let i = 0; i < 100; i++) {
		const value = await read();
		if (value) return value;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error('Timed out waiting.');
}
