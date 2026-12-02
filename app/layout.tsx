import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Commonplace | Study' };

const appearanceInitScript = `(function(){try{var raw=localStorage.getItem('commonplace-appearance');if(!raw)return;var s=JSON.parse(raw);var root=document.documentElement;var meta=document.querySelector('meta[name="color-scheme"]');if(s&&typeof s.theme==='string'&&['light','sepia','dark'].includes(s.theme)){root.dataset.theme=s.theme;if(meta)meta.content=s.theme==='dark'?'dark':'light';}if(s&&typeof s.textSize==='string'&&['sm','md','lg'].includes(s.textSize)){root.dataset.textSize=s.textSize;}}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: appearanceInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
