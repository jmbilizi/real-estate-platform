/** A positive integer from the environment. An unset or invalid value gives the fallback. */
export function envInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
