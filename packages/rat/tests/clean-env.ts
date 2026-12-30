/**
 * The environment without settings for rat, its collector or gawk. In CI the job carries the
 * settings of the hosted collector, and a collector that a test starts must not read them.
 */
export function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(COLLECTOR|GAWK|RAT_QUACK)_/.test(key)) env[key] = value;
  }
  return env;
}
