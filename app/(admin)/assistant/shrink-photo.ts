import { MAX_PHOTO_CHARS, photoSize } from "@/lib/assistant/photos";

/** A photo ready to send: base64 JPEG and a small preview (data: URL) for the chat. */
export type ReadyPhoto = { data: string; preview: string };

/**
 * Shrinks a photo in the browser: phone photos are several MB, more than a request may carry and more detail than
 * Claude reads. Drawing it again also drops its metadata (such as the location). Throws when the browser cannot open the file.
 */
export async function shrinkPhoto(file: Blob): Promise<ReadyPhoto> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" });
  const draw = (width: number, height: number, quality: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#fff"; // a PNG's transparent background would turn black
    c.fillRect(0, 0, width, height);
    c.imageSmoothingQuality = "high";
    c.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", quality);
  };
  try {
    const small = 240 / Math.max(img.width, img.height);
    const preview = draw(Math.max(1, Math.round(img.width * Math.min(1, small))), Math.max(1, Math.round(img.height * Math.min(1, small))), 0.7);
    for (const [factor, quality] of [[1, 0.82], [1, 0.68], [0.8, 0.7], [0.6, 0.7], [0.4, 0.6], [0.25, 0.5]]) {
      const { width, height } = photoSize(img.width, img.height, factor);
      const data = draw(width, height, quality).split(",")[1] ?? "";
      if (data && data.length <= MAX_PHOTO_CHARS) return { data, preview };
    }
    throw new Error("No se pudo abrir una de las fotos. Usa JPG o PNG.");
  } finally {
    img.close();
  }
}
