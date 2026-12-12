import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { FeatureFlags } from '@wedding-planner/shared';
import { json } from '../lib/api';
import { useFeatureFlags } from '../lib/feature-flags';
import { queryClient } from '../lib/query';
import { useToast } from '../lib/toast';
import { ErrorPanel, Spinner } from './ui';
export function FeatureFlagsSection({ weddingId, owner }: { weddingId: string; owner: boolean }) {
  const flags = useFeatureFlags(weddingId),
    toast = useToast();
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);
  const change = useMutation({
    mutationFn: (enabled: boolean) =>
      json<FeatureFlags>('/api/weddings/' + weddingId + '/flags/expense_charts', 'PUT', {
        enabled,
      }),
    onSuccess: (value) => {
      queryClient.setQueryData(['flags', weddingId], value);
      toast('Chart preference saved.', 'success');
    },
    onError: () => toast('Chart preference could not be saved.', 'error'),
    onSettled: () => setPendingValue(null),
  });
  return (
    <section className="surface">
      <h2>Planning preferences</h2>
      <p className="muted">Owners choose how this wedding’s expense page is displayed.</p>
      {flags.isPending ? (
        <Spinner label="Loading preferences…" />
      ) : flags.isError ? (
        <ErrorPanel message="Preferences could not be loaded." retry={() => void flags.refetch()} />
      ) : (
        <label>
          <input
            type="checkbox"
            checked={pendingValue ?? flags.data.expenseCharts}
            disabled={!owner || change.isPending}
            onChange={(event) => {
              setPendingValue(event.target.checked);
              change.mutate(event.target.checked);
            }}
          />{' '}
          Show budget and spending charts on the expense page
        </label>
      )}
      <p className="field-hint">Expense totals, the sheet and exported reports remain available.</p>
    </section>
  );
}
