// Бүх хувьсагч × 12 timestep-ийг L00 (512²)-аас задалж, 256²-д буулгаж, нэг binary болгоно
const fs = require("fs");
const path = require("path");
const Lerc = require("lerc");

const CRF = "E:/Naraa/UBHUB/FS_visiual/crf";
const OUTDIR = "E:/Naraa/UBHUB/FS_visiual/data";
const SLICES = 12;
// node decode_all.js <prefix> <suffix> [level=L00] [srcSize=512]
const LEVEL = process.argv[4] || "L00";
const SRC = process.argv[5] ? parseInt(process.argv[5], 10) : 512;
const OUT = 512;                     // гаралт 512²
const NODATA = -8192;

// Ашиглалт: node decode_all.js <prefix> <outSuffix>
//   node decode_all.js 1heseg_ ""   → flood.bin / flood_meta.json
//   node decode_all.js 6_ 6          → flood6.bin / flood6_meta.json
const PREFIX = process.argv[2] || "1heseg_";
const SUFFIX = process.argv[3] || "";

const VARS = [
  { dir: PREFIX + "WaterAbsoluteHeight.crf", name: "WaterAbsoluteHeight", bands: 1, key: "absH" },
  { dir: PREFIX + "WaterDepth.crf",          name: "WaterDepth",          bands: 1, key: "depth" },
  { dir: PREFIX + "WaterVelocityVector.crf", name: "WaterVelocityVector", bands: 2, key: "uv" }
];

function parseBundle(buf) {
  const HEADER = 64, N = 128 * 128, tiles = [];
  for (let i = 0; i < N; i++) {
    const p = HEADER + i * 8;
    const val = BigInt(buf.readUInt32LE(p)) + (BigInt(buf.readUInt32LE(p + 4)) << 32n);
    const size = Number(val >> 40n);
    if (size > 0) tiles.push({ row: (i / 128) | 0, col: i % 128, offset: Number(val & 0xFFFFFFFFFFn), size });
  }
  return tiles;
}

function decodeSlice(v, sIdx) {
  const sName = "S" + sIdx.toString(16).padStart(4, "0");
  const bundle = path.join(CRF, v.dir, "_alllayers", v.name, sName, LEVEL, "R0000C0000.bundle");
  const buf = fs.readFileSync(bundle);
  const tiles = parseBundle(buf);
  const bands = [];
  for (let b = 0; b < v.bands; b++) { const a = new Float32Array(SRC * SRC); a.fill(NaN); bands.push(a); }
  for (const t of tiles) {
    const blob = buf.subarray(t.offset, t.offset + t.size);
    const ab = blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.length);
    const res = Lerc.decode(ab);
    const tw = res.width, th = res.height, ox = t.col * 256, oy = t.row * 256;
    const mask = res.maskData;
    for (let b = 0; b < v.bands; b++) {
      const src = res.pixels[b];
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          const si = y * tw + x;
          let val = src[si];
          if ((mask && mask[si] === 0) || val === NODATA) val = NaN;
          bands[b][(oy + y) * SRC + (ox + x)] = val;
        }
      }
    }
  }
  return bands;
}

// 512² → 256² (2×2 дундаж, NaN-ийг алгасна)
function downsample(src) {
  const out = new Float32Array(OUT * OUT);
  const f = SRC / OUT; // 2
  for (let y = 0; y < OUT; y++) {
    for (let x = 0; x < OUT; x++) {
      let s = 0, n = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
        const val = src[(y * f + dy) * SRC + (x * f + dx)];
        if (!Number.isNaN(val)) { s += val; n++; }
      }
      out[y * OUT + x] = n ? s / n : NaN;
    }
  }
  return out;
}

function stats(a) {
  let mn = Infinity, mx = -Infinity, n = 0;
  for (const v of a) if (!Number.isNaN(v)) { if (v < mn) mn = v; if (v > mx) mx = v; n++; }
  return { mn, mx, n };
}

(async () => {
  await Lerc.load();
  fs.mkdirSync(OUTDIR, { recursive: true });

  // timestep бүрт: absH, depth, u, v  (256² Float32 тус бүр)
  const perStep = 4;
  const stepFloats = perStep * OUT * OUT;
  const all = new Float32Array(SLICES * stepFloats);

  for (let s = 0; s < SLICES; s++) {
    const absH = downsample(decodeSlice(VARS[0], s)[0]);
    const depth = downsample(decodeSlice(VARS[1], s)[0]);
    const uvBands = decodeSlice(VARS[2], s);
    const u = downsample(uvBands[0]);
    const vv = downsample(uvBands[1]);
    const base = s * stepFloats;
    all.set(absH, base + 0 * OUT * OUT);
    all.set(depth, base + 1 * OUT * OUT);
    all.set(u, base + 2 * OUT * OUT);
    all.set(vv, base + 3 * OUT * OUT);
    if (s === 0 || s === SLICES - 1) {
      console.log(`S${s}: absH`, stats(absH).mn.toFixed(0), stats(absH).mx.toFixed(0),
        "| depth", stats(depth).mn.toFixed(1), stats(depth).mx.toFixed(1),
        "| u", stats(u).mn.toFixed(2), stats(u).mx.toFixed(2));
    }
  }

  fs.writeFileSync(path.join(OUTDIR, "flood" + SUFFIX + ".bin"), Buffer.from(all.buffer));

  // Метадата (conf.json-оос)
  const conf = JSON.parse(fs.readFileSync(path.join(CRF, VARS[0].dir, "conf.json"), "utf8"));
  const ext = conf.extent;
  const timeVals = conf.mdInfo.variables[0].dimensions[0].values;
  const meta = {
    width: OUT, height: OUT, slices: SLICES,
    order: ["absH", "depth", "u", "v"],
    units: "feet",
    wkid: ext.spatialReference.wkid,
    extent: { xmin: ext.xmin, ymin: ext.ymin, xmax: ext.xmax, ymax: ext.ymax },
    timeMs: timeVals,
    nodata: "NaN"
  };
  fs.writeFileSync(path.join(OUTDIR, "flood" + SUFFIX + "_meta.json"), JSON.stringify(meta, null, 2));

  console.log("\nWrote: flood" + SUFFIX + ".bin", (all.byteLength / 1e6).toFixed(1) + " MB");
  console.log("Wrote: flood" + SUFFIX + "_meta.json");
})();
