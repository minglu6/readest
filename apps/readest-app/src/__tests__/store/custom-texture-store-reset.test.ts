import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('@/services/sync/replicaPublish', () => ({
  publishReplicaUpsert: vi.fn(),
  publishReplicaDelete: vi.fn(),
}));
vi.mock('@/services/sync/replicaPersist', () => ({
  getReplicaPersistEnv: () => null,
}));
vi.mock('@/services/sync/migrateLegacy', () => ({
  migrateLegacyReplicas: vi.fn(),
}));
vi.mock('@/services/imageService', () => ({
  computeTextureContentId: vi.fn(),
}));

const unmountSpy = vi.fn();
vi.mock('@/styles/textures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/styles/textures')>();
  return {
    ...actual,
    mountBackgroundTexture: vi.fn(),
    unmountBackgroundTexture: (...args: unknown[]) => unmountSpy(...args),
  };
});

import { useCustomTextureStore } from '@/store/customTextureStore';
import type { CustomTexture } from '@/styles/textures';

function makeTexture(id: string, withBlobUrl = false): CustomTexture {
  return {
    id,
    name: `Texture ${id}`,
    path: `${id}.png`,
    downloadedAt: 1000,
    blobUrl: withBlobUrl ? `blob:test-${id}` : undefined,
    loaded: withBlobUrl,
  } as CustomTexture;
}

beforeEach(() => {
  useCustomTextureStore.setState({ textures: [], loading: false });
  unmountSpy.mockClear();
});

describe('customTextureStore.resetCustomTexture', () => {
  test('clears the textures list', () => {
    useCustomTextureStore.setState({
      textures: [makeTexture('a'), makeTexture('b')],
    });
    expect(useCustomTextureStore.getState().textures).toHaveLength(2);

    useCustomTextureStore.getState().resetCustomTexture();

    expect(useCustomTextureStore.getState().textures).toEqual([]);
  });

  test('revokes blob URLs for any loaded textures', () => {
    const revokeSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined as unknown as void);
    useCustomTextureStore.setState({
      textures: [makeTexture('a', true), makeTexture('b', false), makeTexture('c', true)],
    });

    useCustomTextureStore.getState().resetCustomTexture();

    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-a');
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-c');
    revokeSpy.mockRestore();
  });

  test('unmounts background texture from the document', () => {
    useCustomTextureStore.setState({ textures: [makeTexture('a')] });
    useCustomTextureStore.getState().resetCustomTexture();
    expect(unmountSpy).toHaveBeenCalledTimes(1);
  });

  test('clears loading flag', () => {
    useCustomTextureStore.setState({ textures: [makeTexture('a')], loading: true });
    useCustomTextureStore.getState().resetCustomTexture();
    expect(useCustomTextureStore.getState().loading).toBe(false);
  });

  test('is idempotent on already-empty store', () => {
    useCustomTextureStore.getState().resetCustomTexture();
    useCustomTextureStore.getState().resetCustomTexture();
    expect(useCustomTextureStore.getState().textures).toEqual([]);
  });
});
