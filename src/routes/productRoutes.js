const express = require('express');
const router = express.Router();
const productController = require('../controllers/productController');
const { authenticate } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');
const { preserveUserRlsAfter } = require('../utils/rlsContext');

const uploadImage = preserveUserRlsAfter(upload.single('image'));

router.use(authenticate);

router.get('/', productController.getItems);
router.get('/locations', productController.getStorageLocations);
router.post('/locations', productController.addStorageLocation);
router.get('/:id', productController.getItemById);
router.post('/', uploadImage, upload.verifyUploadedImage, productController.createItem);
router.put('/:id', uploadImage, upload.verifyUploadedImage, productController.updateItem);
router.delete('/:id', productController.deleteItem); // Soft delete -> Trash
router.post('/:id/restore', productController.restoreItem); // Restore from Trash
router.delete('/:id/permanent', productController.permanentDeleteItem); // Hard delete
router.patch('/:id/favorite', productController.toggleFavorite);
router.post('/:id/use', productController.useItem);

module.exports = router;
