/**
 * @vechain/dapp-kit-ui embeds the WalletConnect and VeWorld logos at 2,500 and
 * 6,236 pixels wide, although they are drawn at icon size: about 320 kB of
 * JavaScript that every phone downloads before the app opens.
 * This build step swaps only those two pictures for the same ones at 192 px.
 * If the package changes them, nothing matches and its own pictures are kept.
 */
const fs = require('node:fs');
const path = require('node:path');

const SMALL_BY_WIDTH = {
  2500: path.join(__dirname, 'assets', 'walletconnect-logo.png'),
  6236: path.join(__dirname, 'assets', 'veworld-logo.png'),
};
const PREFIX = 'data:image/png;base64,';
const HUGE_PNG = /data:image\/png;base64,[A-Za-z0-9+/=]{60000,}/g;

module.exports = function shrinkWalletLogos(source) {
  return source.replace(HUGE_PNG, (uri) => {
    // PNG header: the width is the big-endian integer at byte 16.
    const width = Buffer.from(
      uri.slice(PREFIX.length, PREFIX.length + 64), 'base64',
    ).readUInt32BE(16);
    const file = SMALL_BY_WIDTH[width];
    if (!file) return uri;
    this?.addDependency?.(file);
    return PREFIX + fs.readFileSync(file).toString('base64');
  });
};
