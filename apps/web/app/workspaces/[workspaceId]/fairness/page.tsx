import { FairnessDashboard } from '@/features/fairness/fairness-dashboard';

export default async function FairnessPage({params}:{params:Promise<{workspaceId:string}>}) {
  const {workspaceId}=await params;
  return <FairnessDashboard workspaceId={workspaceId}/>;
}
