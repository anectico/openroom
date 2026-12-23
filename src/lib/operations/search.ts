import { z } from 'zod';
import { documentsWaiting, searchDocuments } from '../server/document-search.ts';
import { findRoom } from '../server/rooms.ts';
import { defineOperation, notFound } from './define.ts';

export const searchDocumentsOperation = defineOperation({
	name: 'search_documents',
	summary:
		'Find words inside the current versions of PDF documents, across all rooms or in one. Every word must be on the page; put a phrase in double quotes. Returns the best matching pages with an excerpt. Scanned PDFs without text are not found.',
	role: 'observer',
	http: { method: 'GET', path: '/search' },
	input: z.object({
		query: z.string().trim().min(1).max(200),
		roomId: z.string().optional().describe('Search one room; all rooms when left out.'),
		limit: z.coerce.number().int().min(1).max(100).default(30),
	}),
	output: z.object({
		matches: z.array(
			z.object({
				roomId: z.string(),
				roomName: z.string(),
				fileId: z.string(),
				title: z.string(),
				page: z.number(),
				excerpt: z.string(),
			}),
		),
		waiting: z.number().describe('Documents not read yet; results may be incomplete until this is 0.'),
	}),
	audit: false,
	run: (input) => {
		if (input.roomId && !findRoom(input.roomId)) throw notFound('Room');
		return {
			matches: searchDocuments(input.query, input.roomId ?? null, input.limit),
			waiting: documentsWaiting(),
		};
	},
});
