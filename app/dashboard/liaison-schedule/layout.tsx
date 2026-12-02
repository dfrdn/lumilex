import { requireAppInstalled } from '@/lib/apps/gate';

export default async function LiaisonScheduleLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('liaison');
  return children;
}
