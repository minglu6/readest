import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('@/services/sync/replicaPublish', () => ({
  publishReplicaUpsert: vi.fn(),
  publishReplicaDelete: vi.fn(),
}));
vi.mock('@/services/sync/replicaPersist', () => ({
  getReplicaPersistEnv: () => null,
}));
vi.mock('@/services/sync/adapters/opdsCatalog', () => ({
  OPDS_CATALOG_KIND: 'opds',
  computeOpdsCatalogContentId: (url: string) => `c-${url}`,
}));

import { useCustomOPDSStore } from '@/store/customOPDSStore';
import type { OPDSCatalog } from '@/types/opds';

function makeCatalog(id: string): OPDSCatalog {
  return {
    id,
    name: `Catalog ${id}`,
    title: `Catalog ${id}`,
    url: `https://example.com/${id}`,
    contentId: `c-https://example.com/${id}`,
    addedAt: 1000,
  } as unknown as OPDSCatalog;
}

beforeEach(() => {
  useCustomOPDSStore.setState({ catalogs: [], loading: false });
});

describe('customOPDSStore.resetCustomOPDS', () => {
  test('clears the catalogs list', () => {
    useCustomOPDSStore.setState({
      catalogs: [makeCatalog('a'), makeCatalog('b')],
    });
    expect(useCustomOPDSStore.getState().catalogs).toHaveLength(2);

    useCustomOPDSStore.getState().resetCustomOPDS();

    expect(useCustomOPDSStore.getState().catalogs).toEqual([]);
  });

  test('clears loading flag', () => {
    useCustomOPDSStore.setState({ catalogs: [makeCatalog('a')], loading: true });
    useCustomOPDSStore.getState().resetCustomOPDS();
    expect(useCustomOPDSStore.getState().loading).toBe(false);
  });

  test('is idempotent on already-empty store', () => {
    useCustomOPDSStore.getState().resetCustomOPDS();
    useCustomOPDSStore.getState().resetCustomOPDS();
    expect(useCustomOPDSStore.getState().catalogs).toEqual([]);
  });
});
