import { vercelConfiguration } from './scripts/deployment-config.mjs';
export const config = vercelConfiguration(process.env.RENDER_API_ORIGIN);
