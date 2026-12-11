import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getLot } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Loading } from '../components/ui';
import { LotEditor } from '../components/LotEditor';
import { LotView } from '../components/LotView';

export default function LotPage() {
  const { id = '' } = useParams();
  const { profile, isAdmin } = useAuth();
  const q = useQuery({ queryKey: ['lot', id], queryFn: () => getLot(id), staleTime: 0, refetchOnMount: 'always' });

  if (q.isLoading) return <Loading label="Abrindo o lote…" />;
  if (q.error) return <div className="page"><Alert kind="error">{errorMessage(q.error)}</Alert></div>;
  const lot = q.data!;
  const canEdit = lot.status === 'EM_ABERTO' && (isAdmin || lot.created_by === profile?.user_id);
  if (canEdit) return <LotEditor lot={lot} reload={() => q.refetch()} />;
  return <LotView lot={lot} reload={() => q.refetch()} />;
}
