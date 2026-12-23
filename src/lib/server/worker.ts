import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

export function runWorker<T>(file: string, data: unknown, timeoutMs: number) {
	return new Promise<T>((done, fail) => {
		const worker = new Worker(resolve('src/lib/server', file), {
			workerData: data,
			env: {},
			resourceLimits: { maxOldGenerationSizeMb: 512 },
		});
		const timer = setTimeout(() => {
			fail(new Error('The document took too long to process.'));
			void worker.terminate();
		}, timeoutMs);
		worker.once('message', (message: T) => done(message));
		worker.once('error', fail);
		worker.once('exit', () => {
			clearTimeout(timer);
			fail(new Error('The document could not be processed.'));
		});
	});
}
