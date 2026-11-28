/** The two served origins, matching the config's `webServer` ports. */
export const WEB_ORIGIN = `http://127.0.0.1:${process.env['PERSONAS_WEB_PORT'] ?? '4173'}`;
export const STUDIO_ORIGIN = `http://127.0.0.1:${process.env['PERSONAS_STUDIO_PORT'] ?? '4174'}`;
