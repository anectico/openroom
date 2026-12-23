import { writeFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import {
	degrees,
	PDFDocument,
	PDFOperator,
	PDFOperatorNames,
	type PDFPage,
	rgb,
	StandardFonts,
} from '@cantoo/pdf-lib';

const { bytes, text, pages, path } = workerData as {
	bytes: Uint8Array;
	text: string;
	pages: number | null;
	path: string;
};

let seed = 1;
Math.random = () => {
	seed = (seed * 48_271) % 2_147_483_647;
	return seed / 2_147_483_647;
};

const angle = 28;
const rows = 6;

function viewed(page: PDFPage) {
	const box = page.getCropBox();
	const turn = ((page.getRotation().angle % 360) + 360) % 360;
	const sideways = turn === 90 || turn === 270;
	const width = sideways ? box.height : box.width;
	const height = sideways ? box.width : box.height;
	const at = (u: number, v: number) => {
		if (turn === 90) return { x: box.x + box.width - v, y: box.y + u };
		if (turn === 180) return { x: box.x + box.width - u, y: box.y + box.height - v };
		if (turn === 270) return { x: box.x + v, y: box.y + box.height - u };
		return { x: box.x + u, y: box.y + v };
	};
	return { width, height, turn, at };
}

async function stamp() {
	const doc = await PDFDocument.load(bytes, { updateMetadata: false });
	const all = doc.getPages();
	if (!all.length || (pages !== null && pages !== all.length)) throw new Error('The page count differs.');
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const supported = new Set(font.getCharacterSet());
	const label = [...text]
		.map((c) => (supported.has(c.codePointAt(0) as number) ? c : encodeURIComponent(c)))
		.join('');
	const radians = (angle * Math.PI) / 180;
	const cos = Math.cos(radians);
	const sin = Math.sin(radians);
	for (const page of all) {
		const { width, height, turn, at } = viewed(page);
		const size = Math.max(6, width * 0.013);
		const length = Math.hypot(width, height);
		const unit = `${label}     ·     `;
		const row = unit.repeat(Math.ceil(length / font.widthOfTextAtSize(unit, size)) + 1);
		const span = width * sin + height * cos;
		page.pushOperators(
			PDFOperator.of(PDFOperatorNames.BeginMarkedContent, ['/Artifact']),
			PDFOperator.of(PDFOperatorNames.BeginMarkedContent, ['/OpenRoom']),
		);
		for (let i = 0; i < rows; i++) {
			const offset = span * ((i + 0.5) / rows - 0.5);
			const shift = (i % 2) * width * 0.08;
			const u = width / 2 - sin * offset - cos * (length / 2 + shift);
			const v = height / 2 + cos * offset - sin * (length / 2 + shift);
			page.drawText(row, {
				...at(u, v),
				size,
				font,
				rotate: degrees(angle + turn),
				color: rgb(0.5, 0.5, 0.5),
				opacity: 0.35,
			});
		}
		const fitted = Math.min(Math.max(6, width * 0.0115), (width * 0.94) / font.widthOfTextAtSize(label, 1));
		const labelWidth = font.widthOfTextAtSize(label, fitted);
		const left = (width - labelWidth) / 2;
		const bottom = height * 0.012 + fitted * 0.4;
		page.drawRectangle({
			...at(left - fitted * 0.5, bottom - fitted * 0.4),
			width: labelWidth + fitted,
			height: fitted * 1.5,
			rotate: degrees(turn),
			color: rgb(1, 1, 1),
			opacity: 0.75,
		});
		page.drawText(label, {
			...at(left, bottom),
			size: fitted,
			font,
			rotate: degrees(turn),
			color: rgb(0.15, 0.15, 0.15),
			opacity: 0.85,
		});
		page.pushOperators(
			PDFOperator.of(PDFOperatorNames.EndMarkedContent),
			PDFOperator.of(PDFOperatorNames.EndMarkedContent),
		);
	}
	writeFileSync(path, await doc.save({ updateFieldAppearances: false, addDefaultPage: false }), {
		mode: 0o600,
	});
}

await stamp();
parentPort?.postMessage('done');
