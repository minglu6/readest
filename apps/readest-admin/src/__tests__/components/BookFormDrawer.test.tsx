/**
 * Unit tests for `<BookFormDrawer />` — the dual-mode create / edit drawer
 * that drives the P1-3a upload + edit flows.
 *
 * What we verify:
 * - Create mode: shows the file picker and "上传" submit button.
 * - Edit mode: hides the file picker, shows the read-only hash / format /
 *   size fields, and prefills metadata.
 * - Create mode submit triggers a POST /api/admin/books call.
 * - Edit mode submit triggers a PUT /api/admin/books/:id call.
 * - On a 4xx response the error message is surfaced inline (SGTP §13.7).
 * - Required-field validation prevents submit:
 *    - Create: file is required.
 *    - Edit: title is required.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BookFormDrawer, { type BookFormValues } from '../../components/BookFormDrawer';
import { COVER_EXTRACT_TIMEOUT } from '../../libs/coverExtract';

// Mock the cover extractor so the background backfill is deterministic — the
// real `extractCoverWithTimeout` would dynamically import pdfjs and try to
// render a PDF page under jsdom. Each test overrides the resolved value.
const extractCoverWithTimeoutMock = vi.fn();
vi.mock('../../libs/coverExtract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../libs/coverExtract')>();
  return {
    ...actual,
    extractCoverWithTimeout: (...args: unknown[]) => extractCoverWithTimeoutMock(...args),
  };
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
  vi.restoreAllMocks();
  extractCoverWithTimeoutMock.mockReset();
});

/** Attach a fake file to the create-mode file picker. */
function attachFile(name = 'test.pdf', type = 'application/pdf') {
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(['xxx'], name, { type });
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  fireEvent.change(fileInput);
}

function mockFetchOk(body: unknown = {}) {
  const fn = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => body,
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function mockFetchError(status: number, message: string) {
  const fn = vi.fn().mockResolvedValue({
    ok: false,
    status,
    json: async () => ({ message }),
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('<BookFormDrawer /> create mode', () => {
  it('renders the file picker and the upload submit button', () => {
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(screen.getByRole('dialog', { name: '上传书目' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '上传' })).toBeTruthy();
    // Native file input — easier to grab via tag name than role.
    const inputs = document.querySelectorAll('input[type="file"]');
    expect(inputs.length).toBe(1);
  });

  it('blocks submit when no file is selected and shows an inline error', async () => {
    const onSuccess = vi.fn();
    const fetchSpy = mockFetchOk();
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={onSuccess}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    expect(screen.getByText('请选择要上传的文件')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('POSTs multipart to /api/admin/books on submit and closes on 2xx', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    // No cover blob → no background cover POST; keeps this test focused on the
    // upload + close path.
    extractCoverWithTimeoutMock.mockResolvedValue(null);
    const fetchSpy = mockFetchOk({ id: 'abc' });
    render(
      <BookFormDrawer open mode={{ kind: 'create' }} onClose={onClose} onSuccess={onSuccess} />,
    );
    attachFile();

    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/books');
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).body).toBeInstanceOf(FormData);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('uploads the book WITHOUT a cover field — cover extraction never gates the POST', async () => {
    // Make extraction hang forever: if the POST were awaiting it, the upload
    // would never fire. We assert the POST fires anyway (the bug being fixed:
    // the old flow `await extractCover` before POSTing, freezing big PDFs).
    extractCoverWithTimeoutMock.mockReturnValue(new Promise(() => undefined));
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchSpy = mockFetchOk({ id: 'abc' });
    render(
      <BookFormDrawer open mode={{ kind: 'create' }} onClose={onClose} onSuccess={onSuccess} />,
    );
    attachFile();

    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    // Upload POST fires even though cover extraction is hung.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/books');
    // The initial upload body carries NO cover field — cover is backfilled later.
    expect((init as RequestInit).body).toBeInstanceOf(FormData);
    expect(((init as RequestInit).body as FormData).get('cover')).toBeNull();
    // Success is signalled + drawer closes without waiting on the (hung) cover.
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    // The "正在生成封面…" blocking label no longer exists.
    expect(screen.queryByRole('button', { name: '正在生成封面…' })).toBeNull();
  });

  it('backfills the cover in the background AFTER a successful upload', async () => {
    const cover = new Blob(['img'], { type: 'image/jpeg' });
    extractCoverWithTimeoutMock.mockResolvedValue(cover);
    const onUploaded = vi.fn();
    const onCoverSettled = vi.fn();
    // Route the two POSTs: the upload (returns id), then the cover backfill.
    const fetchSpy = vi.fn(async (url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => (url === '/api/admin/books' ? { id: 'book-77' } : {}),
    }));
    vi.stubGlobal('fetch', fetchSpy);
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
        onUploaded={onUploaded}
        onCoverSettled={onCoverSettled}
      />,
    );
    attachFile();
    fireEvent.click(screen.getByRole('button', { name: '上传' }));

    // Upload first, then the cover backfill POST to /:id/cover.
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith({ coverPending: true }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/admin/books/book-77/cover',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    // The cover POST carries the extracted blob.
    const coverCall = fetchSpy.mock.calls.find(([u]) => u === '/api/admin/books/book-77/cover')!;
    expect((coverCall[1]?.body as FormData).get('cover')).toBeInstanceOf(File);
    await waitFor(() => expect(onCoverSettled).toHaveBeenCalledTimes(1));
  });

  it('settles cleanly when background cover extraction times out', async () => {
    extractCoverWithTimeoutMock.mockResolvedValue(COVER_EXTRACT_TIMEOUT);
    const onCoverSettled = vi.fn();
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'book-9' }),
    }));
    vi.stubGlobal('fetch', fetchSpy);
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
        onCoverSettled={onCoverSettled}
      />,
    );
    attachFile();
    fireEvent.click(screen.getByRole('button', { name: '上传' }));

    // Only the upload POST fires — no cover POST on timeout.
    await waitFor(() => expect(onCoverSettled).toHaveBeenCalledTimes(1));
    expect(fetchSpy.mock.calls.some(([u]) => String(u).endsWith('/cover'))).toBe(false);
  });

  it('no longer renders the 可见部门 picker or its empty-state warning', () => {
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    // The department picker + its "未选可见部门，用户端将不可见" reminder were removed —
    // the company no longer gates user-app visibility by department.
    expect(screen.queryByText('可见部门')).toBeNull();
    expect(screen.queryByText('未选可见部门，用户端将不可见')).toBeNull();
  });

  it('defaults departments to company-wide ("*") in the upload body so the book is visible to everyone', async () => {
    // Visibility regression guard: with the picker gone, an upload must still
    // fan out to all users. `expandDepartments(['*'], users)` → every user;
    // an empty/null departments set would fan out to nobody.
    extractCoverWithTimeoutMock.mockResolvedValue(null);
    const fetchSpy = mockFetchOk({ id: 'abc' });
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    attachFile();
    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(((init as RequestInit).body as FormData).get('departments')).toBe('*');
  });

  it('surfaces server error messages inline', async () => {
    mockFetchError(403, '权限不足');
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    attachFile('x.pdf');
    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('权限不足'));
  });
});

describe('<BookFormDrawer /> create mode — defaultCollectionIds preselect', () => {
  const collections = [
    { id: 'c1', name: '期刊' },
    { id: 'c2', name: '推荐' },
  ];

  /** Find a 书单 checkbox by its visible label text. */
  function collectionCheckbox(label: string): HTMLInputElement {
    const node = screen.getByText(label).closest('label');
    if (!node) throw new Error(`no <label> wrapping "${label}"`);
    const input = node.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    if (!input) throw new Error(`no checkbox inside "${label}" label`);
    return input;
  }

  it('preselects the given collection when defaultCollectionIds is set', () => {
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c1']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(collectionCheckbox('期刊').checked).toBe(true);
    expect(collectionCheckbox('推荐').checked).toBe(false);
  });

  it('selects nothing by default when defaultCollectionIds is absent', () => {
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        collections={collections}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(collectionCheckbox('期刊').checked).toBe(false);
    expect(collectionCheckbox('推荐').checked).toBe(false);
  });

  it('re-seeds the preselection every time the drawer re-opens', () => {
    const { rerender } = render(
      <BookFormDrawer
        open={false}
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c1']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    // Open with c1 as the active filter → c1 preselected.
    rerender(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c1']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(collectionCheckbox('期刊').checked).toBe(true);
    expect(collectionCheckbox('推荐').checked).toBe(false);

    // Close, then re-open while standing in a different collection (c2).
    rerender(
      <BookFormDrawer
        open={false}
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c2']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    rerender(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c2']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(collectionCheckbox('期刊').checked).toBe(false);
    expect(collectionCheckbox('推荐').checked).toBe(true);
  });

  it('submits the preselected collection in the upload body', async () => {
    extractCoverWithTimeoutMock.mockResolvedValue(null);
    const fetchSpy = mockFetchOk({ id: 'abc' });
    render(
      <BookFormDrawer
        open
        mode={{ kind: 'create' }}
        collections={collections}
        defaultCollectionIds={['c1']}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    attachFile();
    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(((init as RequestInit).body as FormData).get('collection_ids')).toBe('c1');
  });
});

describe('<BookFormDrawer /> edit mode', () => {
  const initial: BookFormValues = {
    title: '示例标题',
    author: '作者甲',
    category: '读物',
    departments: ['HR'],
    secrecyLevel: 1,
    description: '一段简介',
    collectionIds: [],
  };

  it('renders "编辑书目" with no file picker and the read-only fields', () => {
    render(
      <BookFormDrawer
        open
        mode={{
          kind: 'edit',
          bookId: 'book-1',
          readonly: { hash: 'h0', format: 'PDF', fileSize: 1024 },
          initial,
        }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    expect(screen.getByRole('dialog', { name: '编辑书目' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存' })).toBeTruthy();
    // No file picker.
    expect(document.querySelectorAll('input[type="file"]').length).toBe(0);
    // Read-only block shows the immutable fields.
    expect(screen.getByText(/h0/)).toBeTruthy();
    expect(screen.getByText(/PDF/)).toBeTruthy();
    // Prefilled title.
    const titleInput = screen.getByPlaceholderText('请填写标题') as HTMLInputElement;
    expect(titleInput.value).toBe('示例标题');
  });

  it('blocks submit when title becomes empty', () => {
    const fetchSpy = mockFetchOk();
    render(
      <BookFormDrawer
        open
        mode={{
          kind: 'edit',
          bookId: 'book-1',
          readonly: { hash: 'h0', format: 'PDF', fileSize: 1024 },
          initial,
        }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    const titleInput = screen.getByPlaceholderText('请填写标题') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByText('请填写标题')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('PUTs JSON to /api/admin/books/:id with the changed fields', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const fetchSpy = mockFetchOk({ id: 'book-1' });
    render(
      <BookFormDrawer
        open
        mode={{
          kind: 'edit',
          bookId: 'book-1',
          readonly: { hash: 'h0', format: 'PDF', fileSize: 1024 },
          initial,
        }}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/books/book-1');
    expect((init as RequestInit).method).toBe('PUT');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.title).toBe('示例标题');
    expect(body.author).toBe('作者甲');
    expect(body.secrecyLevel).toBe(1);
    expect(body.departments).toEqual(['HR']);
    expect(body.category).toBe('读物');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('surfaces server error messages inline on PUT failure', async () => {
    mockFetchError(400, 'secrecyLevel must be an integer 0..3');
    render(
      <BookFormDrawer
        open
        mode={{
          kind: 'edit',
          bookId: 'book-1',
          readonly: { hash: 'h0', format: 'PDF', fileSize: 1024 },
          initial,
        }}
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('secrecyLevel must be an integer'),
    );
  });
});
