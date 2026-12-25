// 투명 여백을 잘라 정사각 320px WebP 로 저장. 사용: node crop_webp.mjs <srcDir> <outDir> name...
import { chromium } from 'playwright';
import fs from 'node:fs';
const [src, out, ...names] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch(); const p = await b.newPage();
await p.setContent('<html><body></body></html>');
for (const n of names) {
  const data = 'data:image/png;base64,' + fs.readFileSync(`${src}/${n}.png`).toString('base64');
  const res = await p.evaluate(async ({ data, size }) => {
    const img = new Image(); img.src = data; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let minX = c.width, minY = c.height, maxX = 0, maxY = 0;
    for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) { if (d[(y * c.width + i) * 4 + 3] > 8) { if (i < minX) minX = i; if (i > maxX) maxX = i; if (y < minY) minY = y; if (y > maxY) maxY = y; } }
    const w = maxX - minX, h = maxY - minY, side = Math.max(w, h) * 1.08;
    const cx = minX + w / 2, cy = minY + h / 2;
    const o = document.createElement('canvas'); o.width = size; o.height = size;
    const ox = o.getContext('2d'); ox.imageSmoothingQuality = 'high';
    ox.drawImage(img, cx - side / 2, cy - side / 2, side, side, 0, 0, size, size);
    return { url: o.toDataURL('image/webp', 0.86), box: [minX, minY, w, h] };
  }, { data, size: 320 });
  const buf = Buffer.from(res.url.split(',')[1], 'base64');
  fs.writeFileSync(`${out}/${n}.webp`, buf);
  console.log(n, res.box.join(','), buf.length);
}
await b.close();
