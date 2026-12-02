import { requireAppInstalled } from '@/lib/apps/gate';

export default async function CasesLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('cases');
  return children;
}
