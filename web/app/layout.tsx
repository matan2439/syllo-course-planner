import type { Metadata, Viewport } from 'next'
import './globals.css'
import ThemeAwareFavicon from '../features/shell/components/ThemeAwareFavicon'
import { AuthProvider } from '../features/auth/AuthProvider'
import { LocaleProvider } from '../features/locale/LocaleProvider'

export const metadata: Metadata = {
  title: 'Syllo — תכנון לימודים, אוניברסיטת תל אביב',
  description: 'Syllo is browser-based academic planning software: organize courses, check degree requirements, and explore study plans with an AI assistant. תוכנה דיגיטלית לתכנון לימודים.',
}

export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FAFAFC' },
    { media: '(prefers-color-scheme: dark)', color: '#0F1117' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="he" dir="rtl" suppressHydrationWarning>
      <head>
        {/* Original Syllo mark artwork, downscaled by the image optimizer. */}
        <link
          id="syllo-favicon"
          rel="icon"
          type="image/png"
          href="/_next/image?url=%2Fbrand%2Fsyllo-mark-light.png&w=128&q=90"
        />
        {/* Seed the theme from the stored tau_theme before paint, so an explicit
            choice survives reload without a flash of the wrong theme.
            No stored choice → the CSS media query follows the OS. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('tau_contrast')==='high')document.documentElement.dataset.contrast='high';var t=localStorage.getItem('tau_theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;var d=document.documentElement.dataset.theme==='dark'||(!document.documentElement.dataset.theme&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var i=document.getElementById('syllo-favicon');if(i)i.href=d?'/_next/image?url=%2Fbrand%2Fsyllo-mark-dark.png&w=128&q=90':'/_next/image?url=%2Fbrand%2Fsyllo-mark-light.png&w=128&q=90'}catch(e){}",
          }}
        />
        <script dangerouslySetInnerHTML={{ __html: "try{var l=localStorage.getItem('tau_locale');if(l==='he'||l==='en'){document.documentElement.lang=l;document.documentElement.dir=l==='he'?'rtl':'ltr'}}catch(e){}" }} />
      </head>
      <body className="min-h-screen antialiased">
        <ThemeAwareFavicon />
        <AuthProvider><LocaleProvider>{children}</LocaleProvider></AuthProvider>
      </body>
    </html>
  )
}
