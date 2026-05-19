import { describe, test, expect, beforeEach, vi } from 'vitest';

// Mute the replica publish side-effects — they're observed by their own
// suite; here we only care about the reset semantics.
vi.mock('@/services/sync/replicaPublish', () => ({
  publishReplicaUpsert: vi.fn(),
  publishReplicaDelete: vi.fn(),
}));
vi.mock('@/services/sync/replicaSettingsSync', () => ({
  markExplicitProviderOrderPublish: vi.fn(),
}));
vi.mock('@/services/sync/replicaPersist', () => ({
  getReplicaPersistEnv: () => null,
}));

import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import type { ImportedDictionary } from '@/services/dictionaries/types';

function makeDict(id: string): ImportedDictionary {
  return {
    id,
    name: `Dict ${id}`,
    bundleDir: `bundles/${id}`,
    contentId: `c-${id}`,
    addedAt: 1000,
  } as ImportedDictionary;
}

describe('customDictionaryStore.resetCustomDictionary', () => {
  beforeEach(() => {
    // Reset to a known empty-but-defaults state. The store's create()
    // factory already initialises `settings` to DEFAULT_DICTIONARY_SETTINGS;
    // mutate via setState so tests start from the same point regardless
    // of cross-test pollution.
    useCustomDictionaryStore.setState((state) => ({
      ...state,
      dictionaries: [],
    }));
  });

  test('clears the imported dictionary list', () => {
    useCustomDictionaryStore.getState().addDictionary(makeDict('a'));
    useCustomDictionaryStore.getState().addDictionary(makeDict('b'));
    expect(useCustomDictionaryStore.getState().dictionaries).toHaveLength(2);

    useCustomDictionaryStore.getState().resetCustomDictionary();

    expect(useCustomDictionaryStore.getState().dictionaries).toEqual([]);
  });

  test('clears providerOrder additions made by addDictionary', () => {
    useCustomDictionaryStore.getState().addDictionary(makeDict('a'));
    expect(useCustomDictionaryStore.getState().settings.providerOrder).toContain('a');

    useCustomDictionaryStore.getState().resetCustomDictionary();

    expect(useCustomDictionaryStore.getState().settings.providerOrder).not.toContain('a');
  });

  test('resets settings to the default shape (not user-modified order)', () => {
    useCustomDictionaryStore.getState().reorder(['custom-id-1', 'custom-id-2']);
    useCustomDictionaryStore.getState().addWebSearch('My Search', 'https://example.com/?q={query}');

    useCustomDictionaryStore.getState().resetCustomDictionary();

    expect(useCustomDictionaryStore.getState().settings.webSearches).toEqual([]);
  });

  test('is idempotent on already-empty store', () => {
    useCustomDictionaryStore.getState().resetCustomDictionary();
    useCustomDictionaryStore.getState().resetCustomDictionary();
    expect(useCustomDictionaryStore.getState().dictionaries).toEqual([]);
  });
});
