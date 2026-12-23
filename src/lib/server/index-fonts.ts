import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type PDFDocument, type PDFFont, type PDFPage, type RGB, StandardFonts } from '@cantoo/pdf-lib';

const scripts = [
	'latin',
	'latin-ext',
	'cyrillic',
	'cyrillic-ext',
	'greek',
	'greek-ext',
	'vietnamese',
	'devanagari',
];

type Face = { font: PDFFont; characters: Set<number> };

export async function indexTypeface(doc: PDFDocument, bold: boolean) {
	const standard = await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
	const plain: Face = { font: standard, characters: new Set(standard.getCharacterSet()) };
	let faces: Face[] | null = null;

	async function wide() {
		if (faces) return faces;
		const fontkit = await import('fontkit');
		doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument['registerFontkit']>[0]);
		faces = [];
		for (const script of scripts) {
			const file = `node_modules/@fontsource/noto-sans/files/noto-sans-${script}-${bold ? 700 : 400}-normal.woff`;
			const font = await doc.embedFont(readFileSync(resolve(file)), { subset: true });
			faces.push({ font, characters: new Set(font.getCharacterSet()) });
		}
		return faces;
	}

	async function runs(text: string) {
		const characters = [...text.normalize('NFC')];
		const covered = characters.every((c) => plain.characters.has(c.codePointAt(0) as number));
		const usable = covered ? [plain] : await wide();
		const out: { font: PDFFont; text: string }[] = [];
		let current = usable[0];
		for (const c of characters) {
			const code = c.codePointAt(0) as number;
			const face = current.characters.has(code)
				? current
				: usable.find((candidate) => candidate.characters.has(code));
			current = face ?? usable[0];
			const last = out.at(-1);
			if (last?.font === current.font) last.text += face ? c : '?';
			else out.push({ font: current.font, text: face ? c : '?' });
		}
		return out;
	}

	const measure = (parts: { font: PDFFont; text: string }[], size: number) =>
		parts.reduce((sum, part) => sum + part.font.widthOfTextAtSize(part.text, size), 0);

	return async (
		page: PDFPage,
		text: string,
		options: { x: number; y: number; size: number; color: RGB; maxWidth: number },
	) => {
		const { size, color, y, maxWidth } = options;
		let parts = await runs(text);
		if (measure(parts, size) > maxWidth) {
			const characters = [...text];
			let low = 0;
			let high = characters.length;
			while (low < high) {
				const middle = Math.ceil((low + high) / 2);
				const shorter = await runs(`${characters.slice(0, middle).join('')}...`);
				if (measure(shorter, size) <= maxWidth) low = middle;
				else high = middle - 1;
			}
			parts = await runs(`${characters.slice(0, low).join('')}...`);
		}
		let x = options.x;
		for (const part of parts) {
			page.drawText(part.text, { x, y, size, font: part.font, color });
			x += part.font.widthOfTextAtSize(part.text, size);
		}
	};
}
