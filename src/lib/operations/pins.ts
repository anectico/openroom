import { pinnedDocuments, welcomeVideo } from '../schemas/personalization.ts';
import { database } from '../server/db/index.ts';
import { pinnedFileIds, welcomeVideoId } from '../server/pins.ts';
import { defineOperation, OpError } from './define.ts';
import { writableRoom } from './rooms.ts';

export const setPinnedDocuments = defineOperation({
	name: 'set_pinned_documents',
	summary:
		'Choose up to six Start here documents in reading order. Replaces the room list; [] clears it. Investors see only documents their link can access. Pinning never grants access.',
	role: 'admin',
	http: { method: 'PUT', path: '/rooms/{roomId}/pins' },
	input: pinnedDocuments,
	output: pinnedDocuments,
	audit: {
		target: (input) => ({ type: 'room', id: input.roomId, roomId: input.roomId }),
		detail: (input) => ({ fileIds: input.fileIds }),
	},
	run: (input) => {
		writableRoom(input.roomId);
		const db = database().sqlite;
		const find = db.prepare('SELECT 1 FROM files WHERE id = ? AND room_id = ?');
		if (input.fileIds.some((id) => !find.get(id, input.roomId)))
			throw new OpError(
				400,
				'invalid_pin',
				'A selected document no longer exists in this room. Refresh the list and try again.',
			);
		db.prepare('DELETE FROM room_pins WHERE room_id = ?').run(input.roomId);
		const insert = db.prepare('INSERT INTO room_pins (room_id, file_id, position) VALUES (?, ?, ?)');
		for (const [position, id] of input.fileIds.entries()) insert.run(input.roomId, id, position);
		return { roomId: input.roomId, fileIds: pinnedFileIds(input.roomId) };
	},
});

export const setWelcomeVideo = defineOperation({
	name: 'set_welcome_video',
	summary:
		'Choose one video from the room to play above Start here, such as a founder pitch, or null to remove it. It is not one of the six pins and does not count toward review progress. Investors see it only if their link can access the file.',
	role: 'admin',
	http: { method: 'PUT', path: '/rooms/{roomId}/welcome-video' },
	input: welcomeVideo,
	output: welcomeVideo,
	audit: {
		target: (input) => ({ type: 'room', id: input.roomId, roomId: input.roomId }),
		detail: (input) => ({ fileId: input.fileId }),
	},
	run: (input) => {
		writableRoom(input.roomId);
		const db = database().sqlite;
		if (input.fileId === null)
			db.prepare('DELETE FROM room_welcome_videos WHERE room_id = ?').run(input.roomId);
		else {
			const file = db
				.prepare('SELECT kind FROM files WHERE id = ? AND room_id = ?')
				.get(input.fileId, input.roomId) as { kind: string } | undefined;
			if (!file)
				throw new OpError(
					400,
					'invalid_video',
					'The selected video no longer exists in this room. Refresh and try again.',
				);
			if (file.kind !== 'video')
				throw new OpError(
					400,
					'invalid_video',
					'Only a video file can be the welcome video. Choose an MP4, WebM or QuickTime file.',
				);
			db.prepare(
				'INSERT INTO room_welcome_videos (room_id, file_id) VALUES (?, ?) ON CONFLICT (room_id) DO UPDATE SET file_id = excluded.file_id',
			).run(input.roomId, input.fileId);
		}
		return { roomId: input.roomId, fileId: welcomeVideoId(input.roomId) };
	},
});
