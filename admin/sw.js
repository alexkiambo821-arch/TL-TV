/* =========================================
   TL TV DIGITAL — ADMIN SERVICE WORKER
   Version 1.0
========================================= */

const CACHE_NAME = "tltv-admin-v1";

/* INSTALL */
self.addEventListener("install", (event) => {
  self.skipWaiting();
});

/* ACTIVATE */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();

      await Promise.all(
        cacheNames
          .filter((name) =>
            name.startsWith("tltv-admin-") &&
            name !== CACHE_NAME
          )
          .map((name) => caches.delete(name))
      );

      await self.clients.claim();
    })()
  );
});

/*
  SECURITY:
  Do not cache admin pages, login sessions,
  Supabase data, API responses or private content.

  The dashboard will load fresh data from
  the server whenever it is opened.
*/

/* END */
