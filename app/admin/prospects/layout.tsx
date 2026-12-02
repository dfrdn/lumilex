import { requireAppInstalled } from '@/lib/apps/gate';

export default async function AdminProspectsLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('intake');
  return children;
}
