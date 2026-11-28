import { api, apiAssetUrl } from '../lib/api';

const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_INPUT = 10 * 1024 * 1024; // reject absurd files before decoding
const MAX_EDGE = 512;

// Long-edge scale, shared by resize (whole image) and crop (selected area).
export function fitWithin(width, height, maxEdge = MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function validateImageFile(file) {
  if (!file) throw new Error('Choose an image first.');
  if (!ALLOWED.includes(file.type)) throw new Error('Use a PNG, JPG, or WEBP image.');
  if (file.size > MAX_INPUT) throw new Error('That image is too large. Choose one under 10 MB.');
}

// Draw the source rectangle onto a white canvas and encode JPEG q0.85.
// JPEG has no alpha; paint white so transparent PNGs do not turn black.
async function toJpegFile(file, bitmap, sx, sy, sw, sh) {
  const { width, height } = fitWithin(sw, sh);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
  bitmap.close?.();
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('Could not process that image.'))), 'image/jpeg', 0.85);
  });
  const name = String(file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
  return new File([blob], `${name}.jpg`, { type: 'image/jpeg' });
}

// Downscale before upload: a phone photo is 3–8 MB, and profile images are
// stored as bytes in Postgres (ADR-040). 512 px JPEG keeps them ~30–120 KB.
export async function resizeImage(file) {
  validateImageFile(file);
  const bitmap = await createImageBitmap(file);
  return toJpegFile(file, bitmap, 0, 0, bitmap.width, bitmap.height);
}

// Crop an area in natural pixels, then downscale to the same 512 px JPEG limit.
export async function cropImage(file, area) {
  const bitmap = await createImageBitmap(file);
  return toJpegFile(file, bitmap, area.x, area.y, area.width, area.height);
}

async function upload(path, file) {
  const resized = await resizeImage(file);
  const form = new FormData();
  form.append('file', resized, resized.name);
  return api.post(path, form);
}

export const uploadAvatar = (file) => upload('seekers/me/avatar', file);
export const removeAvatar = () => api.del('seekers/me/avatar');
export const uploadLogo = (file) => upload('employers/me/logo', file);
export const removeLogo = () => api.del('employers/me/logo');

// The avatar endpoint requires the bearer token, so it cannot be an <img src>;
// fetch the bytes and hand the page an object URL (caller revokes it).
export async function fetchAvatarObjectUrl(userId) {
  if (!userId) return null;
  try {
    return URL.createObjectURL(await api.blob(`seekers/${userId}/avatar`));
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
}

// Public business branding: a plain URL, no token needed.
export const logoUrl = (employerId, version) => apiAssetUrl(
  `employers/${employerId}/logo${version ? `?v=${encodeURIComponent(version)}` : ''}`,
);

// A job's embedded employer: versioned logo URL when profile_images.updated_at
// came along, else a legacy absolute logo_path. Null means initials.
export function employerLogoUrl(employer = {}) {
  if (!employer) return null;
  if (employer.id && employer.logo_updated_at) return logoUrl(employer.id, employer.logo_updated_at);
  return /^https?:\/\//i.test(employer.logo_path || '') ? employer.logo_path : null;
}
