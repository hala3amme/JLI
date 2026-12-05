import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { mkdir, readFile, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { config } from '../config';

export const STORAGE = 'STORAGE';

export interface Storage {
  put(buf: Buffer, ext: string): Promise<string>;
  get(path: string): Promise<Buffer>;
  remove(path: string): Promise<void>;
}

/** Files on local disk. An S3/MinIO class with the same three methods replaces it in production. */
@Injectable()
export class LocalStorage implements Storage {
  async put(buf: Buffer, ext: string) {
    await mkdir(config.storageDir, { recursive: true });
    const name = `${randomUUID()}${ext}`;
    await writeFile(join(config.storageDir, name), buf);
    return name;
  }
  get(path: string) {
    return readFile(join(config.storageDir, path));
  }
  async remove(path: string) {
    await unlink(join(config.storageDir, path)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
}
