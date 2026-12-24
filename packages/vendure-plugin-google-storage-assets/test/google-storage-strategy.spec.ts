import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleStorageAssetConfig } from '../src/config';
import { GoogleStorageStrategy } from '../src/services/google-storage-strategy';

describe('GoogleStorageStrategy', () => {
  let strategy: GoogleStorageStrategy;
  let destination: string | undefined;

  beforeEach(() => {
    googleStorageAssetConfig.current = { bucketName: 'test', presets: {} };
    strategy = new GoogleStorageStrategy();
    destination = undefined;
  });

  afterEach(() => {
    if (destination && existsSync(destination)) unlinkSync(destination);
    vi.restoreAllMocks();
  });

  it('uploads a buffer directly to its destination', async () => {
    const bucket = strategy.storage.bucket('test');
    const file = bucket.file('presets/photo.webp');
    vi.spyOn(strategy.storage, 'bucket').mockReturnValue(bucket);
    vi.spyOn(bucket, 'file').mockReturnValue(file);
    const save = vi.spyOn(file, 'save').mockResolvedValue(undefined);
    vi.spyOn(bucket, 'upload').mockRejectedValue(
      new Error('Unexpected temporary upload'),
    );
    const buffer = Buffer.from('image');
    expect(
      await strategy.writeFileFromBuffer('presets/photo.webp', buffer),
    ).toBe('presets/photo.webp');
    expect(save).toHaveBeenCalledWith(buffer);
  });

  it('removes the temporary download after reading the asset into a buffer', async () => {
    const bucket = strategy.storage.bucket('test');
    const file = bucket.file('preview/photo.jpg');
    vi.spyOn(strategy.storage, 'bucket').mockReturnValue(bucket);
    vi.spyOn(bucket, 'file').mockReturnValue(file);
    vi.spyOn(file, 'download').mockImplementation(async (options) => {
      destination =
        typeof options === 'object' ? options.destination : undefined;
      if (!destination) throw new Error('Expected download destination');
      writeFileSync(destination, 'image');
    });
    expect(await strategy.readFileToBuffer('preview/photo.jpg')).toEqual(
      Buffer.from('image'),
    );
    if (!destination) throw new Error('Expected download destination');
    expect(existsSync(destination)).toBe(false);
  });

  it('removes the partial temporary download when storage fails', async () => {
    const bucket = strategy.storage.bucket('test');
    const file = bucket.file('preview/photo.jpg');
    vi.spyOn(strategy.storage, 'bucket').mockReturnValue(bucket);
    vi.spyOn(bucket, 'file').mockReturnValue(file);
    vi.spyOn(file, 'download').mockImplementation(async (options) => {
      destination =
        typeof options === 'object' ? options.destination : undefined;
      if (!destination) throw new Error('Expected download destination');
      writeFileSync(destination, 'partial');
      throw new Error('Download failed');
    });
    await expect(
      strategy.downloadRemoteToLocalTmpFile('preview/photo.jpg'),
    ).rejects.toThrow('Download failed');
    if (!destination) throw new Error('Expected download destination');
    expect(existsSync(destination)).toBe(false);
  });
});
