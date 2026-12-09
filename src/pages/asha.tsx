import { Users } from 'lucide-react';
import { PageHead, Workspace, type WorkspaceNavItem } from '@/components/workspace';

const nav: WorkspaceNavItem[] = [
  { to: '/asha', label: 'Assisted access', icon: Users, end: true },
];

export function AshaWorkspace() {
  return <Workspace role="asha" workspaceName="ASHA workspace" brief="Care with consent" nav={nav} />;
}

export function AshaHome() {
  return (
    <>
      <PageHead title="Assisted access" lede="Support only the patients who have granted active assisted-access consent." />
      <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
        The consent-bound patient tools are being connected to this workspace.
      </p>
    </>
  );
}
