// Keep a single selection per question, including after a validation error.
export function chooseTradePhoto(input: Element | RadioNodeList | null | undefined, camera: boolean) {
  if (!(input instanceof HTMLInputElement) || input.disabled) return;
  if (camera) input.setAttribute("capture", "environment");
  else input.removeAttribute("capture");
  input.click();
}

export async function prepareTradeEvidenceFile(file: File) {
  if (!file.type.startsWith("image/")) return file;
  if (typeof createImageBitmap !== "function") throw new Error("This browser cannot prepare a privacy-safe assessment photo. Use the TLink field app or a current browser.");
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the assessment photo.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
    if (!blob) throw new Error("This browser could not prepare the assessment photo.");
    const baseName = file.name.replace(/\.[^.]+$/, "") || "assessment-evidence";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
  } finally {
    image.close();
  }
}
