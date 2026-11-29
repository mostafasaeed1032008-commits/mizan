import { Suspense } from 'react';
import { DashboardClient } from '@/components/DashboardClient';

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-muted)] text-sm">
          جارٍ تحميل لوحة ميزان...
        </div>
      }
    >
      <DashboardClient />
    </Suspense>
  );
}
