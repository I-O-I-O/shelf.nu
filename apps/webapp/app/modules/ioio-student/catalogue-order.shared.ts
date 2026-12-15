export const IOIO_PINNED_PRODUCT_IDENTITY_KEYS = [
  "ioio-import:v1:4054afd1553e95a49b6e5425b08b397f1ec86e3391adb87691dd513fe62a9b02",
  "ioio-import:v1:62d4ff795b61f25f77913ce29782856d735a8a2feacdf06ab9d9f3be884c39a6",
] as const;

export function getIoioPinnedProductOrder(
  identityKey: string | null | undefined
) {
  if (!identityKey) return undefined;
  const index = IOIO_PINNED_PRODUCT_IDENTITY_KEYS.indexOf(
    identityKey as (typeof IOIO_PINNED_PRODUCT_IDENTITY_KEYS)[number]
  );
  return index < 0 ? undefined : index;
}
