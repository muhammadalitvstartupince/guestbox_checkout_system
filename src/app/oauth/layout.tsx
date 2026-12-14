import "../globals.css";

export default function OAuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-zinc-950 text-white flex items-center justify-center">
        {children}
      </body>
    </html>
  );
}
