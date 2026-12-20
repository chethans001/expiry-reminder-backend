const crypto = require('crypto');
const path = require('path');
const { getSupabaseServerClient } = require('../utils/supabaseUserSync');

const PRODUCT_IMAGES_BUCKET = 'product-images';

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

function resolveImageExtension(file) {
  const ext = path.extname(file?.originalname || '').toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    return ext;
  }
  return MIME_TO_EXT[(file?.mimetype || '').toLowerCase()] || '.jpg';
}

/**
 * Extracts the storage object path inside `product-images` from a Supabase public URL.
 * Returns null for legacy `/uploads/...` paths or external URLs.
 */
function extractStoragePathFromUrl(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  if (!imageUrl.startsWith('http://') && !imageUrl.startsWith('https://')) {
    return null;
  }

  try {
    const parsed = new URL(imageUrl);
    const marker = `/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/`;
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return null;

    const objectPath = decodeURIComponent(parsed.pathname.slice(idx + marker.length)).replace(/^\/+/, '');
    return objectPath || null;
  } catch {
    return null;
  }
}

/**
 * Uploads an image buffer to Supabase Storage under `<userId>/item-<unique>.<ext>`
 * inside the `product-images` bucket and returns its public HTTPS URL.
 */
async function uploadProductImage(userId, file) {
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    const err = new Error('Image storage service is not configured.');
    err.status = 503;
    throw err;
  }

  if (!file || !Buffer.isBuffer(file.buffer)) {
    const err = new Error('Invalid image file payload.');
    err.status = 400;
    throw err;
  }

  const ext = resolveImageExtension(file);
  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const objectPath = `${userId}/item-${uniqueSuffix}${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .upload(objectPath, file.buffer, {
      contentType: file.mimetype || 'image/jpeg',
      upsert: false
    });

  if (uploadError) {
    console.error('[STORAGE] Supabase upload failed:', uploadError.message);
    const err = new Error('Failed to upload product image.');
    err.status = 502;
    throw err;
  }

  const { data } = supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .getPublicUrl(objectPath);

  if (!data?.publicUrl) {
    const err = new Error('Failed to resolve uploaded product image URL.');
    err.status = 502;
    throw err;
  }

  return data.publicUrl;
}

/**
 * Deletes a stored image from Supabase Storage when given its public URL and owner userId.
 * Safely ignores legacy `/uploads/...`, external URLs, or objects outside `${userId}/`.
 */
async function deleteProductImageByUrl(imageUrl, userId) {
  const objectPath = extractStoragePathFromUrl(imageUrl);
  if (!objectPath) return false;

  if (userId === undefined || userId === null || String(userId).trim() === '') {
    return false;
  }

  const expectedPrefix = `${String(userId).trim()}/`;
  if (!objectPath.startsWith(expectedPrefix)) {
    console.warn(`[STORAGE] Ignored cross-user image deletion attempt for path: ${objectPath}`);
    return false;
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) return false;

  try {
    const { error } = await supabase.storage
      .from(PRODUCT_IMAGES_BUCKET)
      .remove([objectPath]);

    if (error) {
      console.warn('[STORAGE] Failed to delete old product image:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[STORAGE] Unexpected error deleting product image:', err.message);
    return false;
  }
}

module.exports = {
  PRODUCT_IMAGES_BUCKET,
  uploadProductImage,
  extractStoragePathFromUrl,
  deleteProductImageByUrl
};
