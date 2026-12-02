import { requireAppInstalled } from '@/lib/apps/gate';

export default async function TrademarksLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('trademarks');
  return children;
}
