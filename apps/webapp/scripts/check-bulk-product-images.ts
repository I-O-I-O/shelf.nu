import { setTimeout as delay } from "node:timers/promises";
import { discoverBulkProductImage } from "~/modules/ioio-staff/bulk-image-discovery.server";

// Public representative models; this probe reads no inventory, credentials or storage.
const products = [
  ["Raspberry Pi", "4 Model B"],
  ["Raspberry Pi", "5"],
  ["Arduino", "Uno R3"],
  ["Arduino", "Mega 2560"],
  ["Arduino", "Nano 33 IoT"],
  ["Seeed Studio", "XIAO ESP32-S3 Sense"],
  ["Espressif", "ESP32-DevKitC"],
  ["Adafruit", "Feather RP2040"],
  ["Microchip", "PICkit 4"],
  ["Tektronix", "TDS 2024B"],
  ["Rigol", "DS1054Z"],
  ["Siglent", "SDS1104X-E"],
  ["Fluke", "87V"],
  ["UNI-T", "UT61E"],
  ["Keysight", "34461A"],
  ["Weller", "WE1010"],
  ["Hakko", "FX-888D"],
  ["Prusa", "i3 MK3S+"],
  ["Creality", "Ender-3"],
  ["Brother", "PT-E550W"],
  ["Canon", "EOS 600D"],
  ["Nikon", "D90"],
  ["Zoom", "H4n"],
  ["Shure", "SM58"],
];

for (const [manufacturer, title] of products) {
  const sources: string[] = [];
  let found = false;
  for (const source of ["provided", "commons", "openverse"] as const) {
    try {
      const match = await discoverBulkProductImage(
        { manufacturer, title },
        source
      );
      sources.push(
        match
          ? `${source}: ${match.sourceUrl} (${match.license})`
          : `${source}: no match`
      );
      if (match) {
        found = true;
        await writeProbeImage(title, match.dataBase64);
        break;
      }
    } catch (error) {
      sources.push(
        `${source}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (source !== "provided") await delay(3_500);
  }
  console.log(JSON.stringify({ manufacturer, title, found, sources }));
}

async function writeProbeImage(title: string, dataBase64?: string) {
  const folder = process.env.IOIO_IMAGE_PROBE_OUTPUT;
  if (!folder || !dataBase64) return;
  const { writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  await writeFile(
    join(folder, title.replace(/[^\w-]/g, "_") + ".webp"),
    Buffer.from(dataBase64, "base64")
  );
}
