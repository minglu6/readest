'use client';
/**
 * `<BooksListClient />` — the interactive shell for the SGTP 4-zone books
 * list page (see `page.tsx`).
 *
 * Receives the pre-fetched book array from the Server Component and owns
 * the **client-side** filter + pagination state. Per `prd.md` Q3/Q4, both
 * filtering and pagination happen in the browser for the P1-3 iteration
 * (data set is small).
 *
 * Visual contract: only Tailwind tokens from `tailwind.config.ts` — no
 * hardcoded hex except inside the existing atomic components.
 */
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import BookFormDrawer from '@/components/BookFormDrawer';
import Button from '@/components/Button';
import IconButton from '@/components/IconButton';
import Input from '@/components/Input';
import Pagination from '@/components/Pagination';
import SecrecyBadge from '@/components/SecrecyBadge';
import Table, { type ColumnDef } from '@/components/Table';
import { DetailIcon, DownloadIcon } from '@/components/icons';
import type { SecrecyLevel } from '@/libs/business';
import { formatBytes, formatDateTime } from '@/libs/format';
import type { SerializedBook } from './page';

interface Props {
  initialBooks: SerializedBook[];
}

const PAGE_SIZE = 10; // SGTP §8.7 default.

export default function BooksListClient({ initialBooks }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length === 0) return initialBooks;
    return initialBooks.filter((b) => b.title.toLowerCase().includes(q));
  }, [initialBooks, search]);

  // Reset to page 1 if the filter shrinks the list past the current page.
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const visibleBooks = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  const columns: ColumnDef<SerializedBook>[] = [
    {
      key: 'title',
      title: '标题',
      render: (b) => b.title,
    },
    {
      key: 'author',
      title: '作者',
      render: (b) => b.author ?? '—',
    },
    {
      key: 'format',
      title: '格式',
      width: 96,
      render: (b) => b.format,
    },
    {
      key: 'fileSize',
      title: '大小',
      width: 120,
      render: (b) => formatBytes(b.fileSize),
    },
    {
      key: 'departments',
      title: '部门',
      render: (b) => {
        const list = b.metadata.departments;
        if (!list || list.length === 0) return '—';
        return list.join('、');
      },
    },
    {
      key: 'secrecyLevel',
      title: '密级',
      width: 120,
      align: 'center',
      render: (b) => <SecrecyBadge level={b.metadata.secrecyLevel as SecrecyLevel} />,
    },
    {
      key: 'uploadedAt',
      title: '上传时间',
      width: 180,
      render: (b) => formatDateTime(b.uploadedAt),
    },
    {
      key: 'actions',
      title: '操作',
      width: 120,
      align: 'center',
      fixed: 'right',
      render: (b) => (
        // SGTP §8.5 — standard action icon order: detail → edit → copy → delete.
        // Download is not in the canonical 4 actions; we keep `detail` first so
        // the standard order is preserved, then append download.
        <div className='flex items-center justify-center gap-1'>
          <IconButton as='a' href={`/books/${b.id}`} icon={<DetailIcon />} tooltip='详情' />
          <IconButton
            as='a'
            href={`/opds/v1/books/${b.id}/file`}
            icon={<DownloadIcon />}
            tooltip='下载'
          />
        </div>
      ),
    },
  ];

  const handleReset = () => {
    setSearch('');
    setPage(1);
  };

  return (
    <main className='p-page-x space-y-section'>
      <header className='space-y-2'>
        <h1 className='text-heading-2 text-text-primary'>书目列表</h1>
        <p className='text-body-sm text-text-secondary'>
          共 {initialBooks.length} 条记录，当前以 SGTP 4 区结构呈现。
        </p>
      </header>

      {/* Filter zone — SGTP §8.1.1 */}
      <section className='bg-surface p-card flex items-center gap-2 rounded-lg'>
        <div className='w-72'>
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder='搜索标题…'
          />
        </div>
        <Button variant='secondary' onClick={handleReset}>
          重置
        </Button>
        <Button variant='secondary' disabled>
          高级筛选
        </Button>
      </section>

      {/* Action zone — SGTP §8.1.2. Medium-button gap is 8px per §7.5. */}
      <section className='flex justify-end gap-2'>
        <Button variant='primary' onClick={() => setUploadOpen(true)}>
          新增
        </Button>
        <Button variant='secondary' disabled>
          导入
        </Button>
        <Button variant='secondary' disabled>
          导出
        </Button>
      </section>

      {/* Table zone — SGTP §8.2-8.4 */}
      <section className='bg-surface overflow-hidden rounded-lg'>
        <Table<SerializedBook>
          columns={columns}
          dataSource={visibleBooks}
          rowKey='id'
          emptyText={search ? '未找到匹配书目' : '暂无书目'}
        />
      </section>

      {/* Pagination zone — SGTP §8.7 */}
      <section>
        <Pagination
          current={safePage}
          total={filtered.length}
          pageSize={PAGE_SIZE}
          onChange={setPage}
          onJump={setPage}
        />
      </section>

      <BookFormDrawer
        open={uploadOpen}
        mode={{ kind: 'create' }}
        onClose={() => setUploadOpen(false)}
        onSuccess={() => {
          // Re-fetch the server-rendered list with the new row.
          router.refresh();
        }}
      />
    </main>
  );
}
