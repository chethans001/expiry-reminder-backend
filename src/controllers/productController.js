const prisma = require('../config/db');
const { calculateExpiry, getIstDayStart } = require('../utils/calculateExpiry');
const { resolveValidCategoryForUser } = require('../utils/defaultCategories');
const { uploadProductImage, deleteProductImageByUrl } = require('../services/storageService');

function parsePositiveIntId(rawId) {
  if (typeof rawId !== 'string' && typeof rawId !== 'number') return null;
  const trimmed = String(rawId).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const id = Number(trimmed);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateImageUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === null || rawUrl === '') {
    return { valid: true, value: null };
  }
  if (typeof rawUrl !== 'string') {
    return { valid: false, message: 'Invalid image URL.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: true, value: null };
  }
  if (trimmed.startsWith('/uploads/') && !trimmed.includes('..')) {
    return { valid: true, value: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return { valid: true, value: trimmed };
    }
  } catch {
    // invalid URL
  }
  return {
    valid: false,
    message: 'Invalid image URL. Only HTTPS URLs or /uploads/ paths are allowed.'
  };
}

const DEFAULT_STORAGE_LOCATIONS = [
  'Personal Care Shelf',
  'Refrigerator',
  'Freezer',
  'Kitchen Shelf',
  'Kitchen Cabinet',
  'Bathroom Shelf',
  'Bathroom',
  'Medicine Box',
  'Medicine Cabinet',
  'Other'
];

async function getUserStorageLocationsList(userId) {
  const [productLocs, customLogs] = await Promise.all([
    prisma.product.findMany({
      where: { userId, isDeleted: false },
      select: { storageLocation: true },
      distinct: ['storageLocation']
    }),
    prisma.activityLog.findMany({
      where: { userId, action: 'CUSTOM_STORAGE_LOCATION' },
      select: { details: true },
      orderBy: { createdAt: 'asc' }
    })
  ]);

  const seen = new Set(DEFAULT_STORAGE_LOCATIONS.map((l) => l.toLowerCase()));
  const custom = [];

  for (const row of customLogs) {
    const val = typeof row.details === 'string' ? row.details.trim() : '';
    if (val && !seen.has(val.toLowerCase())) {
      seen.add(val.toLowerCase());
      custom.push(val);
    }
  }

  for (const row of productLocs) {
    const val = typeof row.storageLocation === 'string' ? row.storageLocation.trim() : '';
    if (val && !seen.has(val.toLowerCase())) {
      seen.add(val.toLowerCase());
      custom.push(val);
    }
  }

  return custom;
}

// 0. Get Per-User Custom Storage Locations
exports.getStorageLocations = async (req, res) => {
  try {
    const customLocations = await getUserStorageLocationsList(req.user.id);
    return res.json({
      success: true,
      locations: customLocations
    });
  } catch (error) {
    console.error('Fetch storage locations error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch storage locations.' });
  }
};

// 0b. Save Per-User Custom Storage Location
exports.addStorageLocation = async (req, res) => {
  try {
    const rawName = req.body?.name;
    const clean = typeof rawName === 'string' ? rawName.trim().slice(0, 80) : '';
    if (!clean) {
      return res.status(400).json({
        success: false,
        message: 'Storage location name is required.'
      });
    }

    const customLocations = await getUserStorageLocationsList(req.user.id);
    const allKnown = [...DEFAULT_STORAGE_LOCATIONS, ...customLocations];
    const existing = allKnown.find((loc) => loc.toLowerCase() === clean.toLowerCase());

    if (existing) {
      return res.json({
        success: true,
        duplicate: true,
        location: existing
      });
    }

    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        action: 'CUSTOM_STORAGE_LOCATION',
        details: clean
      }
    });

    return res.status(201).json({
      success: true,
      duplicate: false,
      location: clean
    });
  } catch (error) {
    console.error('Create storage location error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save storage location.' });
  }
};

// 1. Get All Items for Current User (with search, filter, sort)
exports.getItems = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      search,
      category,
      location,
      status,
      favorite,
      trash,
      sort = 'expiryAsc',
      limit,
      offset
    } = req.query;

    const isDeleted = trash === 'true';

    // Base filters
    const where = {
      userId,
      isDeleted
    };

    if (favorite === 'true') {
      where.isFavorite = true;
    }

    if (category) {
      const catId = parseInt(category, 10);
      if (!isNaN(catId)) {
        where.categoryId = catId;
      }
    }

    if (location && location !== 'All') {
      where.storageLocation = location;
    }

    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { brand: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
        { storageLocation: { contains: q, mode: 'insensitive' } }
      ];
    }

    // Apply status filter at database level using IST day boundaries for accurate pagination
    if (status && status !== 'all') {
      const s = status.toLowerCase();
      const todayStart = getIstDayStart();
      const tomorrowStart = new Date(todayStart.getTime() + 86400000);
      const day30End = new Date(todayStart.getTime() + 31 * 86400000);
      if (s === 'expired') {
        where.expiryDate = { lt: todayStart };
      } else if (s === 'today' || s === 'expiring-today') {
        where.expiryDate = { gte: todayStart, lt: tomorrowStart };
      } else if (s === 'soon' || s === 'expiring-soon') {
        where.expiryDate = { gte: tomorrowStart, lt: day30End };
      } else if (s === 'safe') {
        where.expiryDate = { gte: day30End };
      }
    }

    // Determine orderBy
    let orderBy = { expiryDate: 'asc' };
    if (sort === 'expiryDesc') orderBy = { expiryDate: 'desc' };
    else if (sort === 'nameAsc') orderBy = { name: 'asc' };
    else if (sort === 'nameDesc') orderBy = { name: 'desc' };
    else if (sort === 'newest') orderBy = { createdAt: 'desc' };
    else if (sort === 'frequent') orderBy = { useCount: 'desc' };

    const hasPagination = limit !== undefined && limit !== '';
    const parsedLimit = hasPagination ? Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100) : undefined;
    const parsedOffset = hasPagination ? Math.max(parseInt(offset, 10) || 0, 0) : 0;

    const [items, totalCount] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy,
        ...(hasPagination ? { take: parsedLimit, skip: parsedOffset } : {}),
        include: {
          category: true
        }
      }),
      hasPagination ? prisma.product.count({ where }) : Promise.resolve(null)
    ]);

    // Attach calculated smart expiry info to every item
    const enrichedItems = items.map(item => {
      const expiryInfo = calculateExpiry(item.expiryDate);
      return {
        ...item,
        ...expiryInfo
      };
    });

    const effectiveTotal = totalCount !== null ? totalCount : enrichedItems.length;

    return res.json({
      success: true,
      count: enrichedItems.length,
      totalCount: effectiveTotal,
      hasMore: hasPagination ? parsedOffset + enrichedItems.length < effectiveTotal : false,
      items: enrichedItems
    });
  } catch (error) {
    console.error('Fetch items error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch items.' });
  }
};

// 2. Get Single Item Details
exports.getItemById = async (req, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }
    const item = await prisma.product.findFirst({
      where: { id, userId: req.user.id },
      include: {
        category: true,
        activityLogs: {
          orderBy: { createdAt: 'desc' },
          take: 10
        }
      }
    });

    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    const expiryInfo = calculateExpiry(item.expiryDate);

    return res.json({
      success: true,
      item: {
        ...item,
        ...expiryInfo
      }
    });
  } catch (error) {
    console.error('Fetch single item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch item details.' });
  }
};

// 3. Add Item
exports.createItem = async (req, res) => {
  let newlyUploadedUrl = null;
  try {
    const {
      name,
      categoryId,
      categoryName,
      brand,
      quantity,
      unit,
      purchaseDate,
      manufacturingDate,
      expiryDate,
      storageLocation,
      notes,
      isFavorite
    } = req.body;

    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanCategoryId = categoryId !== undefined && categoryId !== null ? String(categoryId).trim() : '';

    if (!cleanName || !cleanCategoryId || cleanCategoryId === 'null' || cleanCategoryId === 'undefined' || !expiryDate) {
      return res.status(400).json({
        success: false,
        message: 'Item name, category, and expiry date are required.'
      });
    }

    const { category: validCategory, error: categoryError } = await resolveValidCategoryForUser(
      req.user.id,
      cleanCategoryId,
      categoryName
    );
    if (categoryError || !validCategory) {
      return res.status(400).json({
        success: false,
        message: categoryError || 'Invalid category selected.'
      });
    }

    let imageUrl = null;
    if (req.file) {
      newlyUploadedUrl = await uploadProductImage(req.user.id, req.file);
      imageUrl = newlyUploadedUrl;
    } else if (req.body.imageUrl !== undefined) {
      const urlCheck = validateImageUrl(req.body.imageUrl);
      if (!urlCheck.valid) {
        return res.status(400).json({ success: false, message: urlCheck.message });
      }
      imageUrl = urlCheck.value;
    }

    const parsedQuantity = quantity ? parseFloat(quantity) : 1;

    const newItem = await prisma.product.create({
      data: {
        userId: req.user.id,
        name: name.trim(),
        categoryId: validCategory.id,
        brand: brand ? brand.trim() : null,
        quantity: isNaN(parsedQuantity) ? 1 : parsedQuantity,
        unit: unit || 'pcs',
        purchaseDate: purchaseDate ? new Date(purchaseDate) : null,
        manufacturingDate: manufacturingDate ? new Date(manufacturingDate) : null,
        expiryDate: new Date(expiryDate),
        storageLocation: typeof storageLocation === 'string' ? storageLocation.trim() : '',
        notes: notes ? notes.trim() : null,
        imageUrl,
        isFavorite: isFavorite === 'true' || isFavorite === true
      },
      include: {
        category: true
      }
    });

    // Log Activity
    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        productId: newItem.id,
        action: 'CREATED',
        details: `Added "${newItem.name}" expiring on ${new Date(newItem.expiryDate).toLocaleDateString()}`
      }
    });

    const expiryInfo = calculateExpiry(newItem.expiryDate);

    return res.status(201).json({
      success: true,
      message: 'Item added successfully!',
      item: {
        ...newItem,
        ...expiryInfo
      }
    });
  } catch (error) {
    if (newlyUploadedUrl) {
      try {
        await deleteProductImageByUrl(newlyUploadedUrl, req.user.id);
      } catch (cleanupErr) {
        console.warn('[STORAGE] Cleanup after failed createItem failed:', cleanupErr.message);
      }
    }
    console.error('Create item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create item.' });
  }
};

// 4. Update Item
exports.updateItem = async (req, res) => {
  let newlyUploadedUrl = null;
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    const {
      name,
      categoryId,
      categoryName,
      brand,
      quantity,
      unit,
      purchaseDate,
      manufacturingDate,
      expiryDate,
      storageLocation,
      notes,
      isFavorite
    } = req.body;

    let resolvedCategoryId;
    if (categoryId !== undefined) {
      const cleanCategoryId = categoryId !== null ? String(categoryId).trim() : '';
      if (!cleanCategoryId || cleanCategoryId === 'null' || cleanCategoryId === 'undefined') {
        return res.status(400).json({
          success: false,
          message: 'Category is required and cannot be empty.'
        });
      }
      const { category: validCategory, error: categoryError } = await resolveValidCategoryForUser(
        req.user.id,
        cleanCategoryId,
        categoryName
      );
      if (categoryError || !validCategory) {
        return res.status(400).json({
          success: false,
          message: categoryError || 'Invalid category selected.'
        });
      }
      resolvedCategoryId = validCategory.id;
    }

    const oldImageUrl = existing.imageUrl;
    let imageUrl = oldImageUrl;
    if (req.file) {
      newlyUploadedUrl = await uploadProductImage(req.user.id, req.file);
      imageUrl = newlyUploadedUrl;
    } else if (req.body.removeImage === 'true' || req.body.removeImage === true) {
      imageUrl = null;
    } else if (req.body.imageUrl !== undefined) {
      const urlCheck = validateImageUrl(req.body.imageUrl);
      if (!urlCheck.valid) {
        return res.status(400).json({ success: false, message: urlCheck.message });
      }
      imageUrl = urlCheck.value;
    }

    const updated = await prisma.product.update({
      where: { id },
      data: {
        ...(name && { name: name.trim() }),
        ...(resolvedCategoryId !== undefined && { categoryId: resolvedCategoryId }),
        ...(brand !== undefined && { brand: brand ? brand.trim() : null }),
        ...(quantity !== undefined && { quantity: parseFloat(quantity) }),
        ...(unit && { unit }),
        ...(purchaseDate !== undefined && { purchaseDate: purchaseDate ? new Date(purchaseDate) : null }),
        ...(manufacturingDate !== undefined && { manufacturingDate: manufacturingDate ? new Date(manufacturingDate) : null }),
        ...(expiryDate && { expiryDate: new Date(expiryDate) }),
        ...(storageLocation !== undefined && {
          storageLocation: typeof storageLocation === 'string' ? storageLocation.trim() : ''
        }),
        ...(notes !== undefined && { notes: notes ? notes.trim() : null }),
        ...(isFavorite !== undefined && { isFavorite: isFavorite === 'true' || isFavorite === true }),
        imageUrl
      },
      include: {
        category: true
      }
    });

    if (oldImageUrl && oldImageUrl !== imageUrl) {
      await deleteProductImageByUrl(oldImageUrl, req.user.id);
    }

    // Log Activity
    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        productId: updated.id,
        action: 'UPDATED',
        details: `Updated details for "${updated.name}"`
      }
    });

    const expiryInfo = calculateExpiry(updated.expiryDate);

    return res.json({
      success: true,
      message: 'Item updated successfully!',
      item: {
        ...updated,
        ...expiryInfo
      }
    });
  } catch (error) {
    if (newlyUploadedUrl) {
      try {
        await deleteProductImageByUrl(newlyUploadedUrl, req.user.id);
      } catch (cleanupErr) {
        console.warn('[STORAGE] Cleanup after failed updateItem failed:', cleanupErr.message);
      }
    }
    console.error('Update item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update item.' });
  }
};

// 5. Soft Delete Item (Move to Trash)
exports.deleteItem = async (req, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    await prisma.product.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date()
      }
    });

    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        productId: id,
        action: 'DELETED',
        details: `Moved "${existing.name}" to Trash`
      }
    });

    return res.json({
      success: true,
      message: `"${existing.name}" moved to Trash. You can restore it anytime.`
    });
  } catch (error) {
    console.error('Delete item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete item.' });
  }
};

// 6. Restore Item from Trash
exports.restoreItem = async (req, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    await prisma.product.update({
      where: { id },
      data: {
        isDeleted: false,
        deletedAt: null
      }
    });

    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        productId: id,
        action: 'RESTORED',
        details: `Restored "${existing.name}" from Trash`
      }
    });

    return res.json({
      success: true,
      message: `"${existing.name}" restored successfully.`
    });
  } catch (error) {
    console.error('Restore item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to restore item.' });
  }
};

// 7. Permanent Delete Item
exports.permanentDeleteItem = async (req, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    await prisma.product.delete({
      where: { id }
    });

    if (existing.imageUrl) {
      await deleteProductImageByUrl(existing.imageUrl, req.user.id);
    }

    return res.json({
      success: true,
      message: 'Item permanently deleted.'
    });
  } catch (error) {
    console.error('Permanent delete error:', error);
    return res.status(500).json({ success: false, message: 'Failed to permanently delete item.' });
  }
};

// 8. Toggle Favorite
exports.toggleFavorite = async (req, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { isFavorite: !existing.isFavorite }
    });

    return res.json({
      success: true,
      isFavorite: updated.isFavorite,
      message: updated.isFavorite ? 'Added to favorites' : 'Removed from favorites'
    });
  } catch (error) {
    console.error('Toggle favorite error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update favorite status.' });
  }
};

// 9. Increment Usage Count (Mark Used/Consumed)
exports.useItem = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid item ID.' });
    }

    const existing = await prisma.product.findFirst({
      where: { id, userId: req.user.id, isDeleted: false }
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { useCount: { increment: 1 } }
    });

    await prisma.activityLog.create({
      data: {
        userId: req.user.id,
        productId: id,
        action: 'CONSUMED',
        details: `Used/consumed "${updated.name}" (Used ${updated.useCount} times)`
      }
    });

    return res.json({
      success: true,
      useCount: updated.useCount,
      message: `Used "${updated.name}".`
    });
  } catch (error) {
    console.error('Use item error:', error);
    return res.status(500).json({ success: false, message: 'Failed to record item use.' });
  }
};
