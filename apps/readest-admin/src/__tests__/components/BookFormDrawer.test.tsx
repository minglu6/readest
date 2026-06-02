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

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
  vi.restoreAllMocks();
});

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
    const fetchSpy = mockFetchOk({ id: 'abc' });
    render(
      <BookFormDrawer open mode={{ kind: 'create' }} onClose={onClose} onSuccess={onSuccess} />,
    );
    // Attach a fake file to the picker.
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['xxx'], 'test.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [file] });
    fireEvent.change(fileInput);

    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/books');
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).body).toBeInstanceOf(FormData);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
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
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', {
      value: [new File(['x'], 'x.pdf', { type: 'application/pdf' })],
    });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: '上传' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('权限不足'));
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
