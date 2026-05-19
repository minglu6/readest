import { describe, test, expect, beforeEach } from 'vitest';
import { useSidebarStore } from '@/store/sidebarStore';

beforeEach(() => {
  useSidebarStore.setState({
    sideBarBookKey: null,
    sideBarWidth: '',
    isSideBarVisible: false,
    isSideBarPinned: false,
    searchNavStates: {},
    booknotesNavStates: {},
    searchStatuses: {},
  });
});

describe('sidebarStore.resetSidebar', () => {
  test('clears per-book search and booknote nav states', () => {
    useSidebarStore.getState().setSearchTerm('book1-view0', 'hello');
    useSidebarStore.getState().setSearchStatus('book1-view0', 'searching');
    useSidebarStore.getState().setActiveBooknoteType('book1-view0', 'annotation');

    useSidebarStore.getState().resetSidebar();

    expect(useSidebarStore.getState().searchNavStates).toEqual({});
    expect(useSidebarStore.getState().booknotesNavStates).toEqual({});
    expect(useSidebarStore.getState().searchStatuses).toEqual({});
    expect(useSidebarStore.getState().sideBarBookKey).toBeNull();
  });

  test('is idempotent on already-empty store', () => {
    useSidebarStore.getState().resetSidebar();
    useSidebarStore.getState().resetSidebar();
    expect(useSidebarStore.getState().searchNavStates).toEqual({});
  });
});
