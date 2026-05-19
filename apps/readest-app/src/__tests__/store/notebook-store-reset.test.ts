import { describe, test, expect, beforeEach } from 'vitest';
import { useNotebookStore } from '@/store/notebookStore';

beforeEach(() => {
  useNotebookStore.setState({
    notebookWidth: '',
    isNotebookVisible: false,
    isNotebookPinned: false,
    notebookActiveTab: 'notes',
    notebookNewAnnotation: null,
    notebookEditAnnotation: null,
    notebookAnnotationDrafts: {},
  });
});

describe('notebookStore.resetNotebook', () => {
  test('clears per-book annotation state and drafts', () => {
    useNotebookStore.getState().saveNotebookAnnotationDraft('note-1', 'Draft text');
    useNotebookStore.getState().saveNotebookAnnotationDraft('note-2', 'Another draft');
    useNotebookStore.getState().setNotebookActiveTab('ai');
    useNotebookStore.getState().setNotebookVisible(true);

    useNotebookStore.getState().resetNotebook();

    expect(useNotebookStore.getState().notebookAnnotationDrafts).toEqual({});
    expect(useNotebookStore.getState().notebookNewAnnotation).toBeNull();
    expect(useNotebookStore.getState().notebookEditAnnotation).toBeNull();
    // Visibility / pin / tab / width are UI prefs and should reset to initial.
    expect(useNotebookStore.getState().isNotebookVisible).toBe(false);
    expect(useNotebookStore.getState().notebookActiveTab).toBe('notes');
  });

  test('is idempotent on already-empty store', () => {
    useNotebookStore.getState().resetNotebook();
    useNotebookStore.getState().resetNotebook();
    expect(useNotebookStore.getState().notebookAnnotationDrafts).toEqual({});
  });
});
