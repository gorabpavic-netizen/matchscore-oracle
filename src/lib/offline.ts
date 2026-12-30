/** Service worker registration is disabled in the live preview environment. */
export async function registerOffline(): Promise<void> {
  // Handled by vite-plugin-pwa in the Lovable/GitHub TanStack Start build.
}
