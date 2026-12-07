/* 讓手機可以把網站「安裝」成 App 用的最小 Service Worker。
   刻意不做任何快取：每次都直接向網路要最新的程式與資料，避免看到舊資料。 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* 不攔截，照常連網 */ });
