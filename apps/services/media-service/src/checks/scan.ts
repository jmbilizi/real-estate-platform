export type ScanResult = { clean: true } | { clean: false; reason: string };

/**
 * The one place for a virus scan. PRD 9 asks for a scan. The first version has none: the service
 * decodes each image and serves only the new copies. To add a scan, call it here. It runs on the
 * decoded copies, before a file becomes `ready`. A result with `clean: false` rejects the file.
 */
export async function scanBeforeReady(_copies: readonly Buffer[]): Promise<ScanResult> {
  return { clean: true };
}
