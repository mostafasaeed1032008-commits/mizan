import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ميزان | نظام المذاكرة الفردية والانضباط اليومي',
    short_name: 'ميزان',
    description:
      'تطبيق ميزان العربي لتنظيم البلوكات الخمسة المرتبطة بمواقيت الصلاة وتتبع ساعات المذاكرة الفردية والعادات اليومية.',
    start_url: '/',
    display: 'standalone',
    dir: 'rtl',
    lang: 'ar',
    background_color: '#0b0f17',
    theme_color: '#0b0f17',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
}
