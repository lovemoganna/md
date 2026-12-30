import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export const FONT_LICENSE = 'assets/NotoSansSC-OFL.txt';

/** The bundled font ships with the full text of its license. */
export function fontLicense() {
  return {
    name: 'font-license',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: FONT_LICENSE,
        source: readFileSync(new URL('./src/fonts/OFL.txt', import.meta.url)),
      });
    },
  };
}

export default defineConfig({ plugins: [fontLicense()] });
