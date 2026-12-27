// Sestavení aplikace do dist/: jeden app.js (klasický skript – funguje i při otevření index.html ze složky),
// app.css, service worker s seznamem souborů pro offline běh, manifest a ikony.
import * as esbuild from "esbuild";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";

const watch = process.argv.includes("--watch");
const OUT = "dist";
const pkg = JSON.parse(await fs.readFile("package.json", "utf8"));

async function finish(version) {
  const html = (await fs.readFile("src/index.html", "utf8")).replaceAll("__VERSION__", version);
  await fs.writeFile(`${OUT}/index.html`, html);
  // terénní aplikace pro telefon: vlastní stránka a manifest (instaluje se zvlášť, otevírá se rovnou v terénu)
  await fs.writeFile(`${OUT}/teren/index.html`, (await fs.readFile("src/teren.html", "utf8")).replaceAll("__VERSION__", version));
  await fs.writeFile(`${OUT}/teren/manifest.webmanifest`, JSON.stringify({
    id: "./", name: "Oskeruše – terén", short_name: "Oskeruše terén", lang: "cs", start_url: "./", scope: "./", display: "standalone",
    background_color: "#f6f3ec", theme_color: "#8a3b1f", description: "Záznamy o oskeruších v terénu – fotky, plody, zrání, obvod, nové stromy",
    icons: [{ src: "../icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "../icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "../icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  }, null, 1));
  await fs.mkdir(`${OUT}/icons`, { recursive: true });
  for (const f of await fs.readdir("src/icons")) await fs.copyFile(`src/icons/${f}`, `${OUT}/icons/${f}`);
  await fs.writeFile(`${OUT}/manifest.webmanifest`, JSON.stringify({
    name: "Oskeruše – katalog a výsadby", short_name: "Oskeruše", lang: "cs", start_url: "./", scope: "./", display: "standalone",
    background_color: "#f6f3ec", theme_color: "#8a3b1f", description: "Katalog oskeruší Českého středohoří a evidence výsadeb",
    icons: [{ src: "icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  }, null, 1));
  const files = ["./", "index.html", "manifest.webmanifest", "teren/", ...(await list(OUT)).filter(f => !/^(index\.html|sw\.js|manifest\.webmanifest)$|\.map$/.test(f))];
  const forField = f => /^(teren|icons|assets)\//.test(f); // co potřebuje terénní aplikace, zbytek je katalog
  const sw = (await fs.readFile("src/sw.js", "utf8")).replace("__VERSION__", version).replace("__FIELD__", JSON.stringify(files.filter(forField))).replace("__CATALOG__", JSON.stringify(files.filter(f => !forField(f))));
  await fs.writeFile(`${OUT}/sw.js`, sw);
}
async function list(dir, pre = "") {
  const out = [];
  for (const d of await fs.readdir(dir, { withFileTypes: true })) {
    if (d.isDirectory()) out.push(...await list(`${dir}/${d.name}`, `${pre}${d.name}/`)); else out.push(pre + d.name);
  }
  return out;
}
const opts = {
  entryPoints: { app: "src/main.js", "teren/app": "src/teren.js" }, bundle: true, format: "iife", target: ["chrome110", "safari16", "firefox115"],
  outdir: OUT, minify: !watch && process.env.MINIFY !== "0", sourcemap: true, loader: { ".png": "file", ".svg": "file" }, assetNames: "assets/[name]-[hash]",
  metafile: true, logLevel: "info",
};
await fs.rm(OUT, { recursive: true, force: true }); await fs.mkdir(OUT, { recursive: true });
const plugin = { name: "finish", setup(b) { b.onEnd(async r => {
  if (r.errors.length) return;
  const h = crypto.createHash("sha1");
  for (const f of ["app.js", "app.css", "teren/app.js", "teren/app.css", "../src/index.html", "../src/teren.html"]) h.update(await fs.readFile(`${OUT}/${f}`));
  const version = `${pkg.version}-${h.digest("hex").slice(0, 8)}`;
  // verze do app.js (zobrazuje se v aplikaci)
  for (const f of ["app.js", "teren/app.js"]) await fs.writeFile(`${OUT}/${f}`, `var __VERSION__=${JSON.stringify(version)};\n` + await fs.readFile(`${OUT}/${f}`));
  await finish(version);
  console.log(`dist/ verze ${version}`);
}); } };
// import kód from "worker:./x.js" → hotový skript vlákna jako text (worker z vlastního souboru by při otevření ze složky nešel spustit)
const worker = { name: "worker", setup(b) {
  b.onResolve({ filter: /^worker:/ }, a => ({ path: path.resolve(a.resolveDir, a.path.slice(7)), namespace: "worker" }));
  b.onLoad({ filter: /.*/, namespace: "worker" }, async a => {
    const r = await esbuild.build({ entryPoints: [a.path], bundle: true, write: false, format: "iife", target: opts.target, minify: opts.minify, metafile: true });
    return { contents: r.outputFiles[0].text, loader: "text", watchFiles: Object.keys(r.metafile.inputs).map(f => path.resolve(f)) };
  });
} };
if (watch) { const ctx = await esbuild.context({ ...opts, plugins: [worker, plugin] }); await ctx.watch(); }
else await esbuild.build({ ...opts, plugins: [worker, plugin] });
