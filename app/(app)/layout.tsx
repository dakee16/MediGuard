export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen bg-ink-50">
      <main className="relative mx-auto max-w-[1440px] px-4 sm:px-8 lg:px-12 py-12">
        {children}
      </main>
    </div>
  );
}
