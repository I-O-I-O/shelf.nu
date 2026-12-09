import type { ClaudeDiscoveryReply } from "~/modules/ioio-staff/bulk-image-claude.server";
import type { ProductEvidence } from "~/modules/ioio-staff/bulk-image-discovery.server";
import replay from "./replay.json";

const inputs: Record<string, ProductEvidence> = {
  "arduino-uno-r4-wifi": {
    manufacturer: "Arduino",
    title: "Uno R4 WiFi",
    manufacturerPartNumber: "ABX00087",
    knownVariants: ["Uno R4 Minima", "Uno R3"],
  },
  "raspberry-pi-5": {
    manufacturer: "Raspberry Pi",
    title: "5",
    knownVariants: ["5 16GB", "4 Model B"],
  },
  "seeed-xiao-esp32-s3-sense": {
    manufacturer: "Seeed Studio",
    title: "XIAO ESP32-S3 Sense",
    supplierPartNumber: "113991115",
    knownVariants: ["XIAO ESP32-S3 Sense (Pre-Soldered)", "XIAO ESP32-S3"],
  },
  "fluke-87v": {
    manufacturer: "Fluke",
    title: "87V",
    knownVariants: ["87V MAX"],
  },
  "rigol-ds1054z": {
    manufacturer: "Rigol",
    title: "DS1054Z",
    supplierPartNumber: "DS1054Z",
  },
  "bosch-gsr-12v-15": {
    manufacturer: "Bosch",
    title: "GSR 12V-15",
    manufacturerPartNumber: "0 601 868 101",
    knownVariants: ["GSR 12V-15 FC"],
  },
};

export const recordedProducts = replay.records.map((record) => {
  const product = inputs[record.id];
  const pages = new Map<string, string[]>([[record.productPageUrl, []]]);
  for (const candidate of record.imageCandidates) {
    const pageUrl =
      ("productPageUrl" in candidate && candidate.productPageUrl) ||
      record.productPageUrl;
    const images = pages.get(pageUrl) ?? [];
    images.push(candidate.url);
    pages.set(pageUrl, images);
  }
  for (const alternate of record.otherEvidence ?? []) {
    if (!pages.has(alternate.productPageUrl))
      pages.set(alternate.productPageUrl, [alternate.relativeImagePath]);
  }
  const candidates = [...pages.entries()].map(([pageUrl, imageUrls]) => ({
    pageUrl,
    imageUrls,
    identity: {
      manufacturer: product.manufacturer!,
      model: record.reportedProduct,
      sku: record.reportedSku ?? null,
      mpn:
        record.mpn ??
        record.reportedPartNumber ??
        record.reportedOrderNumber ??
        null,
      variant: record.variantStatus,
    },
    evidence: record.identityEvidence,
    reuseEvidence: null,
  }));
  // The normalized transcript has no usage telemetry. These are replay envelope
  // counters for the fixture only. Playback sends zero Claude tool requests.
  const reply: ClaudeDiscoveryReply = {
    candidates,
    usage: { webSearch: 0, webFetch: 0 },
  };
  return { record, product, reply };
});
