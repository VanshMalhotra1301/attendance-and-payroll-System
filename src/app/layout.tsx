import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { ThemeProvider } from '@components/providers/theme-provider';
import { ToastProvider } from '@components/ui/toast';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-sans' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'Bhawani Auto Parts | Employee Attendance, HR & Payroll System',
  description: 'Bhawani Auto Parts employee attendance, HR, and payroll portal.',
};

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var pref = localStorage.getItem('bhawani_theme') || localStorage.getItem('workpulse_theme');
    var dark = pref === 'dark' || (!pref && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {}
})();
`;

const TAB_FETCH_INIT_SCRIPT = `
(function() {
  try {
    if (typeof window === 'undefined' || !window.fetch) return;
    var origFetch = window.fetch;
    window.fetch = function(input, init) {
      try {
        var reqUrl = typeof input === 'string'
          ? input
          : (input && typeof input === 'object' && 'url' in input ? input.url : String(input));
        var parsed = new URL(reqUrl, window.location.origin);
        if (parsed.origin === window.location.origin) {
          var token = window.sessionStorage.getItem('bhawani_tab_token');
          if (token && token.length >= 16) {
            var headers = new Headers(
              (init && init.headers) ||
              (input && typeof input === 'object' && 'headers' in input ? input.headers : undefined)
            );
            if (!headers.has('x-bhawani-tab')) {
              headers.set('x-bhawani-tab', token);
            }
            if (typeof Request !== 'undefined' && input instanceof Request) {
              input = new Request(input, { headers: headers });
              return origFetch.call(this, input, init);
            }
            init = Object.assign({}, init || {}, { headers: headers });
          }
        }
      } catch (e) {}
      return origFetch.call(this, input, init);
    };
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: TAB_FETCH_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <ThemeProvider>
          <ToastProvider>{children}</ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
