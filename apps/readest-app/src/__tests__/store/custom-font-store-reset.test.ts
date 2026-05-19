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
vi.mock('@/services/fontService', () => ({
  computeFontContentId: vi.fn(),
}));

import { useCustomFontStore } from '@/store/customFontStore';
import type { CustomFont } from '@/styles/fonts';

function makeFont(id: string, withBlobUrl = false): CustomFont {
  return {
    id,
    name: `Font ${id}`,
    family: `Family ${id}`,
    path: `${id}.ttf`,
    downloadedAt: 1000,
    blobUrl: withBlobUrl ? `blob:test-${id}` : undefined,
    loaded: withBlobUrl,
  } as CustomFont;
}

beforeEach(() => {
  useCustomFontStore.setState({ fonts: [], loading: false });
});

describe('customFontStore.resetCustomFont', () => {
  test('clears the fonts list', () => {
    useCustomFontStore.setState({ fonts: [makeFont('a'), makeFont('b')] });
    expect(useCustomFontStore.getState().fonts).toHaveLength(2);

    useCustomFontStore.getState().resetCustomFont();

    expect(useCustomFontStore.getState().fonts).toEqual([]);
  });

  test('revokes blob URLs for any loaded fonts', () => {
    const revokeSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined as unknown as void);
    useCustomFontStore.setState({
      fonts: [makeFont('a', true), makeFont('b', false), makeFont('c', true)],
    });

    useCustomFontStore.getState().resetCustomFont();

    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-a');
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-c');
    revokeSpy.mockRestore();
  });

  test('clears loading flag', () => {
    useCustomFontStore.setState({ fonts: [makeFont('a')], loading: true });
    useCustomFontStore.getState().resetCustomFont();
    expect(useCustomFontStore.getState().loading).toBe(false);
  });

  test('is idempotent on already-empty store', () => {
    useCustomFontStore.getState().resetCustomFont();
    useCustomFontStore.getState().resetCustomFont();
    expect(useCustomFontStore.getState().fonts).toEqual([]);
  });
});
