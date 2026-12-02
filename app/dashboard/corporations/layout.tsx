import { requireAppInstalled } from '@/lib/apps/gate';

export default async function CorporationsLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('corporate-secretary');
  return children;
}
