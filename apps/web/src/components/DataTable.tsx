import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import type { ColumnDef, OnChangeFn, SortingState, VisibilityState } from '@tanstack/react-table';
import type { Page } from '../lib/types';
import { useToast } from '../lib/toast';
import { Button, Icon, Spinner } from './ui';
interface Props<T extends { id: string }> {
  columns: ColumnDef<T, unknown>[];
  page?: Page<T>;
  loading: boolean;
  error?: boolean;
  pageIndex: number;
  pageSize: number;
  sorting: SortingState;
  onSort: OnChangeFn<SortingState>;
  onPage: (index: number) => void;
  loadAll?: (signal: AbortSignal) => Promise<T[]>;
  name: string;
  empty: string;
}
const csvCell = (value: unknown) => {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
};
export function DataTable<T extends { id: string }>({
  columns,
  page,
  loading,
  error,
  pageIndex,
  pageSize,
  sorting,
  onSort,
  onPage,
  loadAll,
  name,
  empty,
}: Props<T>) {
  const reduce = useReducedMotion();
  const [visibility, setVisibility] = useState<VisibilityState>({ createdAt: false }),
    [exporting, setExporting] = useState(false),
    controller = useRef<AbortController | null>(null),
    toast = useToast();
  useEffect(() => () => controller.current?.abort(), []);
  const table = useReactTable({
    columns,
    data: page?.items ?? [],
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    manualSorting: true,
    manualPagination: true,
    pageCount: Math.ceil((page?.total ?? 0) / pageSize),
    state: { sorting, columnVisibility: visibility, pagination: { pageIndex, pageSize } },
    onSortingChange: onSort,
    onColumnVisibilityChange: setVisibility,
  });
  const exportRows = async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setExporting(true);
    try {
      const rows = loadAll ? await loadAll(abort.signal) : (page?.items ?? []);
      if (abort.signal.aborted) return;
      const visible = table.getVisibleLeafColumns().filter((column) => column.accessorFn);
      const headers = visible.map((column) =>
        typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id,
      );
      const content =
        [
          headers,
          ...rows.map((row, index) => visible.map((column) => column.accessorFn?.(row, index))),
        ]
          .map((row) => row.map(csvCell).join(','))
          .join('\r\n') + '\r\n';
      const url = URL.createObjectURL(
          new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8' }),
        ),
        anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name + '.csv';
      anchor.hidden = true;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Exported ' + rows.length + ' records.', 'success');
    } catch {
      if (!abort.signal.aborted) toast('The CSV could not be exported. Please try again.', 'error');
    } finally {
      if (!abort.signal.aborted) setExporting(false);
    }
  };
  const total = page?.total ?? 0,
    count = Math.max(1, Math.ceil(total / pageSize));
  return (
    <section className="table-surface" aria-label={name + ' table'}>
      <div className="table-toolbar">
        <p className="muted">
          {total} {name.toLowerCase()}
          <span className="table-total-note"> · organised and up to date</span>
        </p>
        <div className="table-tools">
          <details className="column-menu">
            <summary>
              <Icon name="menu" size={16} />
              Columns
            </summary>
            <div className="column-options">
              {table
                .getAllLeafColumns()
                .filter((column) => column.getCanHide())
                .map((column) => (
                  <label key={column.id}>
                    <input
                      type="checkbox"
                      checked={column.getIsVisible()}
                      onChange={column.getToggleVisibilityHandler()}
                    />
                    {typeof column.columnDef.header === 'string'
                      ? column.columnDef.header
                      : column.id}
                  </label>
                ))}
            </div>
          </details>
          <Button
            variant="ghost"
            onClick={() => void exportRows()}
            disabled={exporting || loading || !total}
          >
            <Icon name="download" size={16} />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        </div>
      </div>
      {loading && !page ? (
        <Spinner label={'Loading ' + name.toLowerCase() + '…'} />
      ) : error ? (
        <p className="table-message" role="alert">
          This list could not be loaded. Try refreshing the page.
        </p>
      ) : (
        <div
          className="table-scroll"
          role="region"
          tabIndex={0}
          aria-label={'Scrollable ' + name.toLowerCase() + ' table'}
        >
          <table>
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        header.column.getIsSorted() === 'asc'
                          ? 'ascending'
                          : header.column.getIsSorted() === 'desc'
                            ? 'descending'
                            : undefined
                      }
                    >
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <button type="button" onClick={header.column.getToggleSortingHandler()}>
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <span aria-hidden="true">
                            {header.column.getIsSorted() === 'asc'
                              ? '↑'
                              : header.column.getIsSorted() === 'desc'
                                ? '↓'
                                : '↕'}
                          </span>
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {table.getRowModel().rows.map((row) => (
                  <motion.tr
                    key={row.id}
                    layout={!reduce}
                    initial={reduce ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.12 }}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </motion.tr>
                ))}
              </AnimatePresence>
              {!table.getRowModel().rows.length && (
                <tr>
                  <td colSpan={table.getVisibleLeafColumns().length} className="table-message">
                    {empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="table-pagination">
        <span>
          {total
            ? 'Showing ' +
              (pageIndex * pageSize + 1) +
              '–' +
              Math.min((pageIndex + 1) * pageSize, total) +
              ' of ' +
              total
            : 'No records yet'}
        </span>
        <div>
          <Button
            variant="ghost"
            onClick={() => onPage(pageIndex - 1)}
            disabled={pageIndex === 0 || loading}
            aria-label="Previous page"
          >
            <Icon name="chevron" size={16} />
          </Button>
          <span>
            Page {pageIndex + 1} of {count}
          </span>
          <Button
            variant="ghost"
            onClick={() => onPage(pageIndex + 1)}
            disabled={pageIndex + 1 >= count || loading}
            aria-label="Next page"
          >
            <Icon name="chevron" size={16} />
          </Button>
        </div>
      </div>
    </section>
  );
}
