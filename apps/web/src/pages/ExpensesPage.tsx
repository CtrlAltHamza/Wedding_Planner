import { useFeatureFlags } from '../lib/feature-flags';
import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, json, download, upload, ApiError } from '../lib/api';
import type {
  BudgetRecord,
  EventRecord,
  ExpenseRecord,
  FinanceSummary,
  Page,
  VendorRecord,
  WeddingOutlet,
} from '../lib/types';
import { queryClient } from '../lib/query';
import { money } from '../lib/time';
import { useToast } from '../lib/toast';
import { BudgetForm } from '../components/BudgetForm';
import { ExpenseCharts } from '../components/ExpenseCharts';
import { ExpenseDetails } from '../components/ExpenseDetails';
import { ExpenseForm } from '../components/ExpenseForm';
import { ExpenseSheet } from '../components/ExpenseSheet';
import type { UndoEntry } from '../components/ExpenseSheet';
import { Button, ErrorPanel, Icon, Modal, Spinner } from '../components/ui';
export function ExpensesPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    toast = useToast(),
    base = '/api/weddings/' + wedding.id,
    edit = wedding.role !== 'viewer';
  const [search, setSearch] = useState(''),
    [debounced, setDebounced] = useState(''),
    [category, setCategory] = useState(''),
    [eventId, setEvent] = useState(''),
    [status, setStatus] = useState(''),
    [sort, setSort] = useState('incurredOn'),
    [direction, setDirection] = useState('desc'),
    [page, setPage] = useState(0),
    [open, setOpen] = useState(false),
    [editing, setEditing] = useState<ExpenseRecord | null>(null),
    [deleting, setDeleting] = useState<ExpenseRecord | null>(null),
    [detail, setDetail] = useState<ExpenseRecord | null>(null),
    [budgetOpen, setBudgetOpen] = useState(false),
    [undo, setUndo] = useState<UndoEntry[]>([]),
    [cellPending, setCellPending] = useState(false),
    [exporting, setExporting] = useState(false),
    [importFile, setImportFile] = useState<File | null>(null),
    [importOpen, setImportOpen] = useState(false);
  const flags = useFeatureFlags(wedding.id);
  const lock = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const query = new URLSearchParams({
    search: debounced,
    sort,
    direction,
    limit: '20',
    offset: String(page * 20),
  });
  if (category) query.set('category', category);
  if (eventId) query.set('eventId', eventId);
  if (status) query.set('status', status);
  const key = ['expenses', wedding.id, query.toString()];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Page<ExpenseRecord>>(base + '/expenses?' + query, { signal }),
  });
  const finance = useQuery({
    queryKey: ['finance', wedding.id],
    queryFn: ({ signal }) => api<FinanceSummary>(base + '/financial-summary', { signal }),
  });
  const events = useQuery({
    queryKey: ['expense-events', wedding.id],
    queryFn: async ({ signal }) => {
      const rows: EventRecord[] = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const result = await api<Page<EventRecord>>(base + '/events?limit=100&offset=' + offset, {
          signal,
        });
        rows.push(...result.items);
        if (rows.length >= result.total) break;
      }
      return rows;
    },
  });
  const vendors = useQuery({
    queryKey: ['expense-vendors', wedding.id],
    queryFn: async ({ signal }) => {
      const rows: VendorRecord[] = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const result = await api<Page<VendorRecord>>(base + '/vendors?limit=100&offset=' + offset, {
          signal,
        });
        rows.push(...result.items);
        if (rows.length >= result.total) break;
      }
      return rows;
    },
  });
  const budgets = useQuery({
    queryKey: ['budgets', wedding.id],
    queryFn: ({ signal }) => api<{ items: BudgetRecord[] }>(base + '/budgets', { signal }),
  });
  const refresh = () => {
    for (const prefix of ['expenses', 'finance', 'dashboard', 'budgets'])
      void queryClient.invalidateQueries({ queryKey: [prefix, wedding.id] });
  };
  const replace = (row: ExpenseRecord) => {
    queryClient.setQueriesData<Page<ExpenseRecord>>(
      { queryKey: ['expenses', wedding.id] },
      (old) =>
        old ? { ...old, items: old.items.map((item) => (item.id === row.id ? row : item)) } : old,
    );
    queryClient.setQueryData(['expense', wedding.id, row.id], row);
    refresh();
  };
  const fail = (e: Error) =>
    toast(e instanceof ApiError ? e.message : 'The change could not be completed.', 'error');
  const save = useMutation({
    mutationFn: (value: Record<string, unknown>) =>
      json<ExpenseRecord>(
        base + '/expenses' + (editing ? '/' + editing.id : ''),
        editing ? 'PATCH' : 'POST',
        value,
      ),
    onSuccess: (row) => {
      replace(row);
      setOpen(false);
      if (editing) setUndo((old) => old.filter((entry) => entry.id !== editing.id));
      toast(editing ? 'Expense updated.' : 'Expense added.', 'success');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (row: ExpenseRecord) => api(base + '/expenses/' + row.id, { method: 'DELETE' }),
    onSuccess: () => {
      setUndo((old) => old.filter((entry) => entry.id !== deleting?.id));
      setDeleting(null);
      refresh();
      toast('Expense removed.', 'success');
    },
    onError: fail,
  });
  const budgetSave = useMutation({
    mutationFn: (items: { category: string; amountMinor: number }[]) =>
      json(base + '/budgets', 'PUT', { items }),
    onSuccess: () => {
      refresh();
      setBudgetOpen(false);
      toast('Category budgets saved.', 'success');
    },
    onError: fail,
  });
  const csvImport = useMutation({
    mutationFn: async () => {
      if (!importFile || !importFile.size || importFile.size > 262144)
        throw new Error('Choose a nonempty CSV file up to 256 KiB.');
      return upload<{ imported: number }>(base + '/expenses/import.csv', importFile, 'text/csv');
    },
    onSuccess: () => {
      refresh();
      setImportOpen(false);
      setImportFile(null);
      toast('CSV expenses imported.', 'success');
    },
    onError: (e) => toast(e.message, 'error'),
  });
  const patch = async (row: ExpenseRecord, value: Record<string, unknown>) => {
    if (lock.current) throw new Error('Please wait for the current edit.');
    lock.current = true;
    setCellPending(true);
    try {
      const before: Record<string, unknown> = {};
      for (const field of Object.keys(value))
        if (field !== 'expectedRevision')
          before[field] = (row as unknown as Record<string, unknown>)[field];
      const result = await json<ExpenseRecord>(base + '/expenses/' + row.id, 'PATCH', value);
      replace(result);
      setUndo((old) => [...old, { id: row.id, before, revision: result.revision }].slice(-20));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'EDIT_CONFLICT') {
        setUndo((old) => old.filter((entry) => entry.id !== row.id));
        refresh();
      }
      throw e;
    } finally {
      lock.current = false;
      setCellPending(false);
    }
  };
  const undoLast = async () => {
    const entry = undo.at(-1);
    if (!entry || lock.current) return;
    lock.current = true;
    setCellPending(true);
    try {
      const result = await json<ExpenseRecord>(base + '/expenses/' + entry.id, 'PATCH', {
        ...entry.before,
        expectedRevision: entry.revision,
      });
      replace(result);
      setUndo((old) => {
        const next = old.slice(0, -1),
          index = next.map((item) => item.id).lastIndexOf(entry.id);
        return next.map((item, i) => (i === index ? { ...item, revision: result.revision } : item));
      });
      toast('Cell edit undone.', 'success');
    } catch (e) {
      setUndo((old) => old.filter((item) => item.id !== entry.id));
      refresh();
      fail(e as Error);
    } finally {
      lock.current = false;
      setCellPending(false);
    }
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const blob = await download(base + '/expenses/export.csv'),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'wedding-expenses.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      fail(e as Error);
    } finally {
      setExporting(false);
    }
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">EVERY DETAIL, ACCOUNTED FOR</p>
          <h1>Your expense sheet.</h1>
          <p className="muted">A clear picture of what’s planned, paid, and still ahead.</p>
        </div>
        {edit && (
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Icon name="plus" />
            Add expense
          </Button>
        )}
      </div>
      {finance.isPending ? (
        <Spinner label="Loading financial totals…" />
      ) : finance.isError ? (
        <ErrorPanel
          message="Financial totals could not be loaded."
          retry={() => void finance.refetch()}
        />
      ) : (
        <>
          <div className="metric-grid">
            {[
              ['Wedding budget', finance.data.budgetMinor],
              ['Committed', finance.data.committedMinor],
              ['Paid', finance.data.paidMinor],
              ['Outstanding', finance.data.outstandingMinor],
            ].map(([label, value]) => (
              <div className="surface metric-card" key={label}>
                <p className="muted">{label}</p>
                <strong>{money(Number(value), wedding.currency)}</strong>
              </div>
            ))}
          </div>
          {flags.isPending ? (
            <Spinner label="Loading chart preference…" />
          ) : flags.isError ? (
            <ErrorPanel
              message="Chart preference could not be loaded."
              retry={() => void flags.refetch()}
            />
          ) : (
            flags.data.expenseCharts && <ExpenseCharts summary={finance.data} />
          )}
        </>
      )}
      <div className="expense-actions">
        {edit && (
          <>
            <Button
              variant="secondary"
              disabled={!budgets.data}
              onClick={() => setBudgetOpen(true)}
            >
              Set category budgets
            </Button>
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              Import CSV
            </Button>
          </>
        )}
        <Button variant="secondary" disabled={exporting} onClick={() => void exportCsv()}>
          <Icon name="download" size={16} />
          {exporting ? 'Exporting…' : 'Export all expenses'}
        </Button>
      </div>
      <div className="list-filters">
        <label className="search-field">
          <Icon name="search" />
          <span className="sr-only">Search expenses</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find an expense…"
          />
        </label>
        {[
          [
            'Category',
            category,
            setCategory,
            ['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other'],
          ],
          ['Payment status', status, setStatus, ['unpaid', 'partial', 'paid']],
        ].map(([label, value, set, options]) => (
          <label className="filter-select" key={String(label)}>
            <span className="sr-only">{String(label)}</span>
            <select
              value={value as string}
              onChange={(event) => {
                (set as (value: string) => void)(event.target.value);
                setPage(0);
              }}
            >
              <option value="">
                {label === 'Category' ? 'All categories' : 'All payment statuses'}
              </option>
              {(options as string[]).map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
        ))}
        <label className="filter-select">
          <span className="sr-only">Event filter</span>
          <select
            value={eventId}
            onChange={(event) => {
              setEvent(event.target.value);
              setPage(0);
            }}
          >
            <option value="">All events</option>
            {events.data?.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-select">
          <span className="sr-only">Sort expenses</span>
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value);
              setPage(0);
            }}
          >
            <option value="incurredOn">Incurred date</option>
            <option value="description">Description</option>
            <option value="amountMinor">Amount</option>
            <option value="createdAt">Created</option>
          </select>
        </label>
        <Button
          variant="ghost"
          onClick={() => {
            setDirection((old) => (old === 'asc' ? 'desc' : 'asc'));
            setPage(0);
          }}
        >
          {direction === 'asc' ? 'Ascending' : 'Descending'}
        </Button>
      </div>
      {list.isPending ? (
        <Spinner label="Loading expense sheet…" />
      ) : list.isError ? (
        <ErrorPanel message="Expenses could not be loaded." retry={() => void list.refetch()} />
      ) : (
        <>
          <ExpenseSheet
            rows={list.data.items}
            events={events.data ?? []}
            wedding={wedding}
            pending={cellPending}
            onPatch={patch}
            onDetails={setDetail}
            onEdit={(row) => {
              setEditing(row);
              setOpen(true);
            }}
            onDelete={setDeleting}
            onUndo={() => void undoLast()}
            canUndo={!!undo.length}
          />
          <div className="table-pagination">
            <span>
              {list.data.total} expenses · page {page + 1}
            </span>
            <Button variant="ghost" disabled={!page} onClick={() => setPage((old) => old - 1)}>
              Previous
            </Button>
            <Button
              variant="ghost"
              disabled={(page + 1) * 20 >= list.data.total}
              onClick={() => setPage((old) => old + 1)}
            >
              Next
            </Button>
          </div>
        </>
      )}
      <Modal
        open={open}
        onClose={() => {
          if (!save.isPending) setOpen(false);
        }}
        title={editing ? 'Edit expense' : 'Add expense'}
      >
        {open && (
          <ExpenseForm
            key={editing?.id ?? 'new'}
            expense={editing}
            wedding={wedding}
            events={events.data ?? []}
            vendors={vendors.data ?? []}
            pending={save.isPending}
            onSave={(value) => save.mutate(value)}
            onClose={() => setOpen(false)}
          />
        )}
      </Modal>
      <Modal
        open={!!deleting}
        onClose={() => {
          if (!remove.isPending) setDeleting(null);
        }}
        title="Delete this expense?"
        description={
          'This also removes its payment records and receipts. ' + (deleting?.description ?? '')
        }
      >
        <div className="form-actions">
          <Button variant="secondary" disabled={remove.isPending} onClick={() => setDeleting(null)}>
            Keep expense
          </Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => {
              if (deleting) remove.mutate(deleting);
            }}
          >
            Delete expense
          </Button>
        </div>
      </Modal>
      <Modal
        open={budgetOpen}
        onClose={() => {
          if (!budgetSave.isPending) setBudgetOpen(false);
        }}
        title="Category budgets"
      >
        {budgetOpen && budgets.data && (
          <BudgetForm
            budgets={budgets.data.items}
            wedding={wedding}
            pending={budgetSave.isPending}
            onSave={(items) => budgetSave.mutate(items)}
            onClose={() => setBudgetOpen(false)}
          />
        )}
      </Modal>
      <Modal
        open={importOpen}
        onClose={() => {
          if (!csvImport.isPending) setImportOpen(false);
        }}
        title="Import expense CSV"
        description="The whole file is validated before any expenses are added. Up to 500 rows and 256 KiB."
      >
        <form
          className="stack-form"
          onSubmit={(event) => {
            event.preventDefault();
            csvImport.mutate();
          }}
        >
          <p className="field-hint">
            Required headers: eventId, description, amountMinor, currency, category, vendorId,
            incurredOn. Use integer minor units, event/vendor IDs from this wedding, and YYYY-MM-DD
            dates. Export existing expenses for the format. Import adds new records.
          </p>
          <label>
            CSV file
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <Button disabled={!importFile || csvImport.isPending}>
            {csvImport.isPending ? 'Importing…' : 'Validate & import'}
          </Button>
        </form>
      </Modal>
      {detail && (
        <ExpenseDetails
          expense={detail}
          wedding={wedding}
          onClose={() => setDetail(null)}
          onChanged={refresh}
        />
      )}
    </>
  );
}
