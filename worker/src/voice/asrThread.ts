import { parentPort } from 'node:worker_threads';
import { decodeAudioToPcm16k } from './decodeAudio';
import { MissingPackError, transcribePcmWorker, type AsrThreadReply } from './tinyasr';

/** Luồng riêng để nghe tin thoại, mở từ tinyasr.ts. Mỗi lúc chỉ nhận một tin. */
async function hear(audio: Uint8Array, context?: string): Promise<AsrThreadReply> {
  try {
    const pcm = await decodeAudioToPcm16k(
      Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength)
    );
    if (!pcm || pcm.length < 800) return { kind: 'done', result: null };
    return { kind: 'done', result: await transcribePcmWorker(pcm, context) };
  } catch (err) {
    if (err instanceof MissingPackError) return { kind: 'missing', file: err.file };
    return { kind: 'error', error: (err as Error).message };
  }
}

parentPort?.on('message', (m: { audio: Uint8Array; context?: string }) => {
  void hear(m.audio, m.context).then((reply) => parentPort?.postMessage(reply));
});
