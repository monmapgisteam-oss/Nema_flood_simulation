// Compact Cache v2 bundle-ийг задалж, LERC tile-ийг тайлж туршина
const fs = require("fs");
const path = require("path");
const Lerc = require("lerc");

const CRF = "E:/Naraa/UBHUB/FS_visiual/crf";
const bundlePath = path.join(CRF,
  "1heseg_WaterAbsoluteHeight.crf/_alllayers/WaterAbsoluteHeight/S0000/L00/R0000C0000.bundle");

function parseBundle(buf) {
  // Esri Compact Cache v2: 64 байт header, дараа нь 128x128 индекс (8 байт/бичлэг)
  const HEADER = 64;
  const INDEX_ENTRIES = 128 * 128;
  const tiles = [];
  for (let i = 0; i < INDEX_ENTRIES; i++) {
    const p = HEADER + i * 8;
    const lo = buf.readUInt32LE(p);
    const hi = buf.readUInt32LE(p + 4);
    const val = BigInt(lo) + (BigInt(hi) << 32n);
    const offset = Number(val & 0xFFFFFFFFFFn);      // доод 40 бит
    const size = Number(val >> 40n);                  // дээд 24 бит
    if (size > 0) {
      const row = Math.floor(i / 128), col = i % 128;
      tiles.push({ row, col, offset, size });
    }
  }
  return tiles;
}

(async () => {
  await Lerc.load();
  const buf = fs.readFileSync(bundlePath);
  console.log("bundle size:", buf.length);
  const tiles = parseBundle(buf);
  console.log("non-empty tiles:", tiles.length);
  console.log("first tiles:", tiles.slice(0, 6).map(t => `(${t.row},${t.col}) off=${t.offset} size=${t.size}`));

  if (!tiles.length) { console.log("NO TILES"); return; }

  // Эхний tile-ийг LERC-ээр тайлна
  const t = tiles[0];
  const blob = buf.subarray(t.offset, t.offset + t.size);
  // Магадгүй эхний 4 байт нь урт (length prefix) байж болзошгүй — хоёуланг шалгана
  let res;
  try {
    res = Lerc.decode(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.length));
  } catch (e) {
    console.log("direct decode failed:", e.message, "→ trying with 4-byte length prefix skip");
    const blob2 = blob.subarray(4);
    res = Lerc.decode(blob2.buffer.slice(blob2.byteOffset, blob2.byteOffset + blob2.length));
  }
  const px = res.pixels[0];
  let mn = Infinity, mx = -Infinity, valid = 0;
  const nodata = -8192;
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    if (v === nodata || (res.maskData && res.maskData[i] === 0)) continue;
    if (v < mn) mn = v; if (v > mx) mx = v; valid++;
  }
  console.log("decoded tile:", res.width + "x" + res.height, "bands:", res.bandCount, "pixelType:", res.pixelType);
  console.log("value min/max (valid):", mn.toFixed(2), "/", mx.toFixed(2), "validPx:", valid);
  console.log("EXPECTED (feet): ~4025 .. 5686");
})();
