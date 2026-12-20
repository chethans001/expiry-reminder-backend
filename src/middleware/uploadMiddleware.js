const multer = require('multer');
const path = require('path');

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const allowedExt = /\.(jpeg|jpg|png|webp)$/i;
  const allowedMime = /^image\/(jpeg|jpg|png|webp)$/i;
  const ext = allowedExt.test(path.extname(file.originalname || ''));
  const mime = allowedMime.test(file.mimetype || '');

  if (ext && mime) {
    return cb(null, true);
  }
  const err = new Error('Only image files (JPEG, JPG, PNG, WEBP) are allowed.');
  err.status = 400;
  cb(err);
};

function hasValidImageMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return true;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }

  // WEBP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return true;
  }

  return false;
}

const verifyUploadedImage = (req, res, next) => {
  if (!req.file) return next();
  if (!hasValidImageMagicBytes(req.file.buffer)) {
    return res.status(400).json({
      success: false,
      message: 'Uploaded file is not a valid JPEG, PNG, or WEBP image.'
    });
  }
  return next();
};

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB limit
  fileFilter
});

upload.verifyUploadedImage = verifyUploadedImage;
upload.hasValidImageMagicBytes = hasValidImageMagicBytes;

module.exports = upload;
