import { requireAppInstalled } from '@/lib/apps/gate';

export default async function LiaisonCommandLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('liaison');
  return children;
}
