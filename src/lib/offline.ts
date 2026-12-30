/** The only service-worker registrar. Preview and development must never cache the shell. */
export async function registerOffline(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const hostname = window.location.hostname.toLowerCase();
  const lovableHost =
    hostname.endsWith(".lovable.app") ||
    hostname.endsWith(".gpt-eng.com") ||
    hostname.endsWith(".gptengineer.run");
  const preview =
    lovableHost &&
    (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(hostname.split(".")[0] ?? "") ||
      /^project--.+-dev$/.test(hostname.split(".")[0] ?? ""));
  const internal = ["lovableproject.com", "lovableproject-dev.com", "beta.lovable.dev"].some(
    (h) => hostname === h || hostname.endsWith(`.${h}`),
  );
  const refused =
    !import.meta.env.PROD ||
    window.self !== window.top ||
    preview ||
    internal ||
    new URLSearchParams(location.search).get("sw") === "off";
  try {
    if (refused) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations
          .filter((r) =>
            [r.active, r.waiting, r.installing].some(
              (w) => w && new URL(w.scriptURL).pathname === "/sw.js",
            ),
          )
          .map((r) => r.unregister()),
      );
      return;
    }
    const { registerSW } = await import("virtual:pwa-register");
    registerSW({
      immediate: true,
      onRegisteredSW: async (_, registration) => {
        if (!registration) return;
        // Prime the first SSR navigation after the worker takes control.
        const cache = await caches.open(`workbox-runtime-${registration.scope}`);
        if (!(await cache.match(location.pathname)))
          await cache.add(location.pathname).catch(() => undefined);
      },
    });
  } catch {
    /* Offline installation is optional; never block the calculator. */
  }
}
