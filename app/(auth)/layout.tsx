/**
 * Sign-in and set-password: a single centred card on the page canvas, the
 * same at every width.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <main className="flex-1 min-w-0 flex items-center justify-center px-4 py-12 sm:px-8">{children}</main>
    </div>
  );
}
