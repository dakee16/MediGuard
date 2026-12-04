import { AppNav } from "../../components/nav/app-nav";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen bg-ink-50">
      <AppNav />

      <main className="relative lg:pl-32 lg:pr-8 px-4 pt-6 pb-32 lg:py-8 max-w-5xl lg:ml-0 lg:mr-auto">
        {children}
      </main>
    </div>
  );
}
