import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/**
 * public/index.html fontları önceden yükler. Web dışa aktarımı varlığı içeriğinin MD5'iyle
 * adlandırır (assets/assets/fonts/<ad>.<md5>.ttf); font dosyası değişirse bağlantı da
 * güncellenmeli, yoksa font iki kez indirilir.
 */
describe('font önyüklemesi', () => {
  const html = readFileSync(root('public/index.html'), 'utf8');

  it.each(['PressStart2P_400Regular', 'VT323_400Regular'])('%s güncel karmayla', (name) => {
    const md5 = createHash('md5')
      .update(readFileSync(root(`assets/fonts/${name}.ttf`)))
      .digest('hex');
    expect(html).toContain(`href="/assets/assets/fonts/${name}.${md5}.ttf"`);
  });
});
