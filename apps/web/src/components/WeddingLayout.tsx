import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { api } from '../lib/api';
import type { Wedding } from '../lib/types';
import { ErrorPanel, Spinner } from './ui';
export function WeddingLayout() {
  const { weddingId } = useParams(),
    reduce = useReducedMotion(),
    wedding = useQuery({
      queryKey: ['wedding', weddingId],
      queryFn: ({ signal }) => api<Wedding>('/api/weddings/' + weddingId, { signal }),
    });
  if (wedding.isPending) return <Spinner label="Opening your celebration…" />;
  if (wedding.isError)
    return (
      <>
        <ErrorPanel
          message="This celebration is unavailable or your access has changed."
          retry={() => void wedding.refetch()}
        />
        <Link to="/app" className="text-link">
          Return to your celebrations
        </Link>
      </>
    );
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <Outlet key={wedding.data.id} context={{ wedding: wedding.data }} />
    </motion.div>
  );
}
