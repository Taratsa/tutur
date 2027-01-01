// Gill Sans adalah font komersial: berkasnya tidak di-commit ke repo publik,
// melainkan diunduh dari taratsa.id sebelum build. Berkas yang sudah ada dilewati.

const target = new URL("../ui/src/assets/fonts/", import.meta.url).pathname;
const source = "https://taratsa.id/assets/fonts/";

const fonts: [remote: string, local: string][] = [
  ["Gill Sans Light", "light"],
  ["Gill Sans Light Italic", "light-italic"],
  ["Gill Sans", "regular"],
  ["Gill Sans Italic", "italic"],
  ["Gill Sans Medium", "medium"],
  ["Gill Sans Medium Italic", "medium-italic"],
  ["Gill Sans Bold", "bold"],
  ["Gill Sans Bold Italic", "bold-italic"],
];

await Promise.all(
  fonts.map(async ([remote, local]) => {
    const path = `${target}gill-sans-${local}.otf`;
    if (await Bun.file(path).exists()) return;

    const url = `${source}${encodeURIComponent(remote)}.otf`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Gagal mengunduh ${url}: HTTP ${response.status}`);
    const bytes = await response.bytes();
    // "OTTO" = tanda berkas OpenType/CFF; mencegah halaman galat tersimpan sebagai font.
    if (new TextDecoder().decode(bytes.subarray(0, 4)) !== "OTTO") {
      throw new Error(`${url} bukan berkas OpenType`);
    }
    await Bun.write(path, bytes);
    console.log(`FONT ${path}`);
  }),
);
