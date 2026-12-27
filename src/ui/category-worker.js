// Vlákno na pozadí: fotka (Blob) → příznaky plodů. Sestavuje se zvlášť a vkládá se do app.js jako text (build.mjs), aby fungovalo i při otevření index.html ze složky.
import { featuresOf } from "../core/category-fruits.js";
self.onmessage = async ({ data: { blob } }) => {
  try {
    const bmp = await createImageBitmap(blob), W = bmp.width, H = bmp.height, g = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close();
    const a = g.getImageData(0, 0, W, H).data, d = new Uint8Array(W * H * 3); for (let i = 0, j = 0; i < a.length; i += 4) { d[j++] = a[i]; d[j++] = a[i + 1]; d[j++] = a[i + 2]; }
    self.postMessage({ F: featuresOf({ W, H, d }) });
  } catch (e) { self.postMessage({ err: e.message || String(e) }); }
};
