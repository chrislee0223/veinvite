// Draws the X preview card of each reward type on the approved reward card.
// Usage: node scripts/share-cards/build-reward-cards.cjs <font.woff2> <output folder>
// Font: Plus Jakarta Sans variable (SIL Open Font License), from @fontsource-variable/plus-jakarta-sans.
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const [font, output] = process.argv.slice(2);
if (!font || !output) throw new Error('Usage: build-reward-cards.cjs <font.woff2> <output folder>');
const data = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const base = data(path.join(__dirname, '../../public/veinvite-og-reward-v2.png'), 'image/png');
const person = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/><path d="M${x - r * 1.75} ${y + r * 3.2}a${r * 1.75} ${r * 1.75} 0 0 1 ${r * 3.5} 0z"/>`;
const cards = {
  onboarding: {title: ['New invite', 'reward.'], line: 'I brought a new friend to VeBetterDAO.',
    icon: person(40, 33, 11) + '<path d="M71 33h7v11h11v7H78v11h-7V51H60v-7h11z"/>'},
  active: {title: ['Friend activity', 'reward.'], line: 'My friends keep using VeBetterDAO.',
    icon: person(29, 43, 8) + person(71, 43, 8) + person(50, 32, 10)},
  leader: {title: ['Leader', 'reward.'], line: 'The most new friends this round.',
    icon: '<path d="M31 24h38v7h12v8c0 10-7 17-16 18-2 4-6 7-11 8v7h11v8H35v-8h11v-7c-5-1-9-4-11-8-9-1-16-8-16-18v-8h12zm0 14h-5v1c0 5 2 8 5 10zm38 0v11c3-2 5-5 5-10v-1z"/>'},
};
const html = ({title, line, icon}) => `<style>
@font-face{font-family:J;src:url(${data(font, 'font/woff2')});font-weight:200 800}
*{margin:0;box-sizing:border-box}body{width:1200px;height:600px;position:relative;font-family:J;background:url(${base});color:#090b18}
canvas{position:absolute;inset:0}
main{position:absolute;left:66px;top:216px}
h1{font-size:88px;line-height:.98;font-weight:800;letter-spacing:-5px;white-space:nowrap}h1 span{color:#ffae0a}
b{display:block;margin-top:26px;font-size:38px;line-height:1.1;font-weight:800;letter-spacing:-1.6px;color:#0a66ff}
p{margin-top:10px;font-size:30px;font-weight:600;letter-spacing:-.8px;color:#7e7e98;white-space:nowrap}
svg{position:absolute;left:742px;top:388px;width:140px;height:140px;border-radius:50%;background:#0b0b0d;border:7px solid #ffc83a;fill:#ffc83a;box-shadow:0 14px 26px rgba(150,95,0,.28)}
</style><canvas width="1200" height="600"></canvas><main><h1>${title[0]}<br><span>${title[1]}</span></h1><b>Earned with VeInvite</b><p>${line}</p></main>
<svg viewBox="0 0 100 100">${icon}</svg>`;

// Fills the old wording from the clean rows just above and below it, so no letter shows through.
async function clearWording(source) {
  await document.fonts.ready;
  const image = Object.assign(new Image(), {src: source});
  await image.decode();
  const ctx = document.querySelector('canvas').getContext('2d');
  ctx.drawImage(image, 0, 0);
  const [left, right, top, bottom] = [56, 712, 206, 516];
  const above = ctx.getImageData(left, top - 1, right - left, 1).data;
  const below = ctx.getImageData(left, bottom, right - left, 1).data;
  const fill = ctx.createImageData(right - left, bottom - top);
  for (let y = 0; y < fill.height; y++) for (let i = 0; i < above.length; i++) {
    fill.data[y * above.length + i] = above[i] + (below[i] - above[i]) * (y / fill.height);
  }
  // Continue the pale circle behind the logo box, which the old wording partly covered.
  const edge = ctx.getImageData(right + 1, top, 1, bottom - top).data;
  for (let y = 0; y < fill.height; y++) for (let x = 0; x < fill.width; x++) {
    const inside = Math.min(1, Math.max(0, (235 - Math.hypot(left + x - 900, top + y - 352)) / 3 + .5));
    for (let c = 0; inside && c < 3; c++) {
      const at = (y * fill.width + x) * 4 + c;
      fill.data[at] += (edge[y * 4 + c] - fill.data[at]) * inside;
    }
  }
  ctx.putImageData(fill, left, top);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({viewport: {width: 1200, height: 600}});
  for (const [name, card] of Object.entries(cards)) {
    await page.setContent(html(card));
    await page.evaluate(clearWording, base);
    await page.screenshot({path: path.join(output, `veinvite-og-${name}-v1.png`)});
  }
  await browser.close();
})();
