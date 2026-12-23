import { parentPort, workerData } from 'node:worker_threads';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const { bytes, maxCharacters } = workerData as { bytes: Uint8Array; maxCharacters: number };

const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, verbosity: 0 });
const doc = await task.promise;
const pages: { page: number; body: string }[] = [];
let left = maxCharacters;
for (let page = 1; page <= doc.numPages && left > 0; page++) {
	const loaded = await doc.getPage(page);
	const content = await loaded.getTextContent();
	const body = content.items
		.map((item) => ('str' in item ? `${item.str}${item.hasEOL ? ' ' : ''}` : ''))
		.join('')
		.normalize('NFKC')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, left);
	left -= body.length;
	if (body) pages.push({ page, body });
	loaded.cleanup();
}
parentPort?.postMessage(pages);
await task.destroy();
