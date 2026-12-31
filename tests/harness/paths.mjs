import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where Foundry is installed. Override with the FOUNDRY_APP environment variable. */
export const APP = process.env.FOUNDRY_APP ?? 'C:/Program Files/Foundry Virtual Tabletop/resources/app';
export const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const appUrl = file => pathToFileURL(path.join(APP, file)).href;
