import { requireAppInstalled } from '@/lib/apps/gate';

export default async function TransportationTariffLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('liaison');
  return children;
}
