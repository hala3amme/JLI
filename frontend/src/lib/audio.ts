// Client-side audio preparation (spec 3.1): the browser strips any video track and turns the sound into
// 16 kHz mono Opus before anything is uploaded, so video never leaves the machine.
const VIDEO = /\.(mp4|mov|mkv|avi|m4v|webm)$/i;

export const isVideo = (f: File) => f.type.startsWith('video/') || VIDEO.test(f.name);

export interface Prepared { blob: Blob; filename: string; videoStripped: boolean }

export async function prepareAudio(file: File, onProgress?: (ratio: number) => void): Promise<Prepared> {
  // Loaded only when needed: the engine is large and most uploads are text.
  const [{ FFmpeg }, { fetchFile }, core, wasm] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
    import('@ffmpeg/core?url'),
    import('@ffmpeg/core/wasm?url'),
  ]);
  const ff = new FFmpeg();
  ff.on('progress', ({ progress }) => onProgress?.(Math.min(1, Math.max(0, progress))));
  await ff.load({ coreURL: core.default, wasmURL: wasm.default });
  const ext = (file.name.match(/\.[^.]+$/)?.[0] ?? '.bin').toLowerCase();
  const input = `input${ext}`;
  await ff.writeFile(input, await fetchFile(file));
  const code = await ff.exec(['-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', 'out.ogg']);
  if (code !== 0) throw new Error('تعذّر تحويل الملف الصوتي');
  const data = (await ff.readFile('out.ogg')) as Uint8Array;
  ff.terminate();
  const copy = new Uint8Array(data); // detach from ffmpeg's memory
  return { blob: new Blob([copy], { type: 'audio/ogg' }), filename: file.name.replace(/\.[^.]+$/, '') + '.ogg', videoStripped: isVideo(file) };
}
