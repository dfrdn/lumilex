import { requireAppInstalled } from '@/lib/apps/gate';

export default async function LibraryLayout({ children }: { children: React.ReactNode }) {
  await requireAppInstalled('library');
  return children;
}
