/** Longest side after downscaling: small print on a receipt stays readable. */
const MAX_SIDE = 2000;

export interface PreparedImage {
  mediaType: "image/jpeg";
  /** Base64 without the data: prefix. */
  data: string;
  /** data: URL for the thumbnail. */
  preview: string;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Turns a camera photo into a JPEG of at most ~2000 px: a few hundred KB instead of several MB,
 * which is faster to send, cheaper to read and drops the original's metadata (EXIF, location).
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.82),
  );
  if (!blob) throw new Error("Could not encode the photo");
  const preview = await blobToDataUrl(blob);
  return { mediaType: "image/jpeg", data: preview.slice(preview.indexOf(",") + 1), preview };
}
