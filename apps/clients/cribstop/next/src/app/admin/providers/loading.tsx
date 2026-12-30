/** Shown while the page loads. The admin layout shows its own state while it checks the roles. */
export default function AdminProvidersLoading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="h-64 animate-pulse rounded-lg bg-surface-alt"
    />
  );
}
