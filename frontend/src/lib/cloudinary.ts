import { api } from "./api";

export type CloudinaryAsset = { secure_url: string; public_id: string; resource_type: string };

/**
 * Upload a media file to Cloudinary using a backend-signed upload.
 * - On web, pass a File/Blob.
 * - On native, pass { uri, name, type }.
 * Returns secure_url to store in your post.
 */
export async function uploadToCloudinary(
  file: any,
  resource_type: "image" | "video" | "raw" = "image",
  folder: string = "posts"
): Promise<CloudinaryAsset> {
  const sig = await api.post("/cloudinary/sign", { folder, resource_type }).then((r) => r.data);

  const form = new FormData();
  form.append("file", file as any);
  form.append("api_key", sig.api_key);
  form.append("timestamp", String(sig.timestamp));
  form.append("signature", sig.signature);
  form.append("folder", sig.folder);

  const res = await fetch(sig.upload_url, { method: "POST", body: form as any });
  if (!res.ok) throw new Error(`Cloudinary upload failed: ${res.status}`);
  const json = await res.json();
  return { secure_url: json.secure_url, public_id: json.public_id, resource_type: json.resource_type };
}
