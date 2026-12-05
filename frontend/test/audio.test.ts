import { beforeEach, describe, expect, it, vi } from 'vitest';

const exec = vi.fn();
const instance = { on: vi.fn(), load: vi.fn(), writeFile: vi.fn(), exec, readFile: vi.fn(), terminate: vi.fn() };
vi.mock('@ffmpeg/ffmpeg', () => ({ FFmpeg: class { constructor() { return instance; } } }));
vi.mock('@ffmpeg/util', () => ({ fetchFile: vi.fn(async () => new Uint8Array([1])) }));
vi.mock('@ffmpeg/core?url', () => ({ default: '/core.js' }));
vi.mock('@ffmpeg/core/wasm?url', () => ({ default: '/core.wasm' }));

import { isVideo, prepareAudio } from '../src/lib/audio';

describe('isVideo', () => {
  it('recognises video by mime type or extension', () => {
    expect(isVideo(new File(['x'], 'a.mp4'))).toBe(true);
    expect(isVideo(new File(['x'], 'a.MOV'))).toBe(true);
    expect(isVideo(new File(['x'], 'a', { type: 'video/mp4' }))).toBe(true);
    expect(isVideo(new File(['x'], 'a.m4a', { type: 'audio/mp4' }))).toBe(false);
  });
});

describe('prepareAudio', () => {
  beforeEach(() => {
    exec.mockReset().mockResolvedValue(0);
    instance.readFile.mockResolvedValue(new Uint8Array([9, 9]));
  });

  it('converts to 16 kHz mono Opus, strips video, reports progress, and renames the file', async () => {
    const onProgress = vi.fn();
    const out = await prepareAudio(new File(['v'], 'meeting.mp4', { type: 'video/mp4' }), onProgress);
    expect(exec).toHaveBeenCalledWith(expect.arrayContaining(['-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus']));
    expect(out).toMatchObject({ filename: 'meeting.ogg', videoStripped: true });
    expect(out.blob.type).toBe('audio/ogg');
    expect(instance.writeFile).toHaveBeenCalledWith('input.mp4', expect.anything());
    expect(instance.terminate).toHaveBeenCalled();
    const progress = instance.on.mock.calls.find((c) => c[0] === 'progress')![1];
    progress({ progress: 1.7 });
    progress({ progress: -1 });
    expect(onProgress).toHaveBeenNthCalledWith(1, 1);
    expect(onProgress).toHaveBeenNthCalledWith(2, 0);
  });

  it('does not mark audio-only files as video, and copes with files without an extension', async () => {
    const a = await prepareAudio(new File(['a'], 'talk.m4a', { type: 'audio/mp4' }));
    expect(a.videoStripped).toBe(false);
    await prepareAudio(new File(['a'], 'noext'));
    expect(instance.writeFile).toHaveBeenLastCalledWith('input.bin', expect.anything());
  });

  it('fails clearly when the conversion fails', async () => {
    exec.mockResolvedValue(1);
    await expect(prepareAudio(new File(['a'], 'x.m4a'))).rejects.toThrow('تعذّر تحويل الملف الصوتي');
  });
});
