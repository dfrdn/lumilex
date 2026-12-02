import { requireAppInstalled } from '@/lib/apps/gate';

export default async function ProspectsLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('intake');
  return children;
}
